import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const esbuild = require('../../../ds-bot/node_modules/esbuild');
const root = new URL('../', import.meta.url);
const source = fs.readFileSync(new URL('entry/src/main/ets/relay/Characters.ts', root), 'utf8');
const android = JSON.parse(fs.readFileSync(new URL('../../mobile/src/components/characterData.json', import.meta.url), 'utf8'));
const raw = fs.readFileSync(new URL('entry/src/main/resources/rawfile/character_data.json', root));
const module = { exports: {} };
vm.runInNewContext(esbuild.transformSync(source, { loader: 'ts', format: 'cjs' }).code, {
  module, exports: module.exports,
  getContext: () => ({ resourceManager: { getRawFileContentSync: () => raw } }),
  require: (id) => {
    assert.equal(id, '@kit.ArkTS');
    return { util: { TextDecoder: { create: () => ({ decodeWithStream: (bytes) => Buffer.from(bytes).toString('utf8') }) } } };
  },
});
const { inkFor, defaultColor } = module.exports;

test('the packaged character artwork and color palette match Android', () => {
  assert.deepEqual(JSON.parse(raw.toString('utf8')), android);
});
test('each configured Bot color follows Android in light and dark themes', () => {
  for (const color of Object.keys(android.inks)) {
    for (const dark of [false, true]) {
      const expected = color === 'deepseek' || color === 'blue' ? '#3964FE' : android.inks[color][dark ? 1 : 0];
      assert.equal(inkFor({ color }, 'sample', '', dark), expected, `${color} dark=${dark}`);
    }
  }
  assert.equal(inkFor({ color: '#123aBC' }, 'sample', '', true), '#123aBC');
  assert.equal(inkFor({ color: 'not-a-color' }, 'sample', '', false), android.inks.gray[0]);
});
function androidDefaultColor(id) {
  let value = 2166136261;
  for (let i = 0; i < id.length; i++) value = Math.imul(value ^ id.charCodeAt(i), 16777619);
  const t = ((value >>> 0) + 1831565813) | 0;
  let n = Math.imul(t ^ (t >>> 15), 1 | t);
  n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
  return android.defaultColors[Math.floor((((n ^ (n >>> 14)) >>> 0) / 4294967296) * android.defaultColors.length)];
}
test('new Bot form uses the Android shape labels and live CharacterAvatar preview', () => {
  const settings = fs.readFileSync(new URL('../entry/src/main/ets/components/SettingsPanel.ets', import.meta.url), 'utf8');
  const shapes = settings.match(/const BOT_SHAPES: string\[\] = \[([^\]]+)\]/)?.[1]
    ?.split(',').map((value) => value.replace(/["'\s]/g, '')).filter(Boolean);
  assert.deepEqual(shapes, android.shapes.slice(0, 13));
  assert.ok(settings.includes('CharacterAvatar({ look: { shape, color: this.newBotColor }'));
  assert.ok(settings.includes('shapeLabel('));
  for (const [shape, label] of [['whale', 'Whale'], ['star', 'Star'], ['moon', 'Moon'], ['wave', 'Wave'], ['squircle', 'Squircle'], ['zed', 'Bull'], ['hex', 'Blossom']]) {
    assert.match(settings, new RegExp(`shape === '${shape}'\\) return this\\.tx\\('.*', '${label}'\\)`));
  }
  assert.ok(settings.includes('CharacterAvatar({ look: { shape: this.newBotShape, color: this.newBotColor }'));
  assert.doesNotMatch(settings, /Button\(this\.shapeEmoji\(/);
  assert.match(settings, /if \(shape === 'star'\) return this\.tx\('星星', 'Star'\)/);
});

test('missing colors use Android stable per-Bot defaults rather than gray', () => {
  for (const id of ['', 'chief', 'bot-1', 'bot-2', '鲸鱼', 'f6d4ab7e']) {
    const color = androidDefaultColor(id);
    assert.equal(defaultColor(id), color);
    assert.equal(inkFor({ color: '' }, id, '', false), color === 'blue' ? '#3964FE' : android.inks[color][0]);
  }
});
