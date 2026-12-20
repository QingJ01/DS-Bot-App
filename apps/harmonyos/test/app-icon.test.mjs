import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const esbuild = require('../../../ds-bot/node_modules/esbuild');
const source = fs.readFileSync(new URL('../entry/src/main/ets/components/AppIcon.ets', import.meta.url), 'utf8');
const index = fs.readFileSync(new URL('../entry/src/main/ets/pages/RelayIndex.ets', import.meta.url), 'utf8');

const fnStart = source.indexOf('function iconPaths(');
const fnEnd = source.indexOf('\n@Component', fnStart);
assert.ok(fnStart >= 0 && fnEnd > fnStart, 'iconPaths is defined');
const fns = source.slice(fnStart, fnEnd);
const start = source.indexOf('  private paint(');
const end = source.indexOf('\n  build()', start);
assert.ok(start >= 0 && end > start, 'AppIcon.paint is defined');
const method = source.slice(start, end).replace('private paint(', 'paint(');
const compiled = esbuild.transformSync(`${fns}\nclass Subject { ${method} }; globalThis.Subject = Subject;`, { loader: 'ts' }).code;

test('each header icon draws the same 24-unit stroke set at the requested pixel size', () => {
  for (const [name, expectedPaths] of [['settings', 2], ['search', 2], ['plus', 2], ['unknown', 0]]) {
    const calls = [];
    const sandbox = {
      LengthMetricsUnit: { PX: 'px' },
      Path2D: class { constructor(path, unit) { calls.push(['path', path, unit]); } },
    };
    vm.runInNewContext(compiled, sandbox);
    const subject = new sandbox.Subject();
    subject.iconName = name;
    subject.edge = 21;
    subject.ink = '#141414';
    subject.strokeWidth = 2;
    subject.getUIContext = () => ({ vp2px: (value) => value * 3.5 });
    subject.context = {
      clearRect: (...args) => calls.push(['clear', ...args]),
      save() {}, restore() {},
      scale: (...args) => calls.push(['scale', ...args]),
      stroke: (...args) => calls.push(['stroke', ...args]),
    };
    subject.paint();
    const paths = calls.filter((call) => call[0] === 'path');
    assert.equal(paths.length, expectedPaths, `${name} path count`);
    assert.ok(paths.every((call) => call[2] === 'px'));
    assert.equal(calls.find((call) => call[0] === 'scale')[1], (21 * 3.5) / 24);
    assert.equal(calls.find((call) => call[0] === 'scale')[2], (21 * 3.5) / 24);
    assert.equal(calls.filter((call) => call[0] === 'stroke').length, expectedPaths);
  }
});

test('AppIcon strokes a Feather-style line icon rather than drawing text or emoji', () => {
  assert.match(source, /context\.strokeStyle = this\.ink;/);
  assert.match(source, /context\.lineWidth = this\.strokeWidth;/);
  assert.match(source, /context\.lineCap = 'round';/);
  assert.match(source, /context\.lineJoin = 'round';/);
  assert.match(source, /context\.stroke\(new Path2D\(path, LengthMetricsUnit\.PX\)\)/);
  assert.match(source, /export struct AppIcon\b/);
  assert.match(source, /export struct AppIconButton\b/);
  assert.match(source, /'M12 5v14'/);
  assert.match(source, /'M21 21l-4\.35-4\.35'/);
  assert.doesNotMatch(source, /[⚙⌕＋🐋⭐]/u);
  assert.doesNotMatch(source, /SymbolGlyph|Image\(/);
});

test('home top bar uses three identical circular icon buttons instead of text glyphs', () => {
  const homeStart = index.indexOf('@Builder private home()');
  const homeEnd = index.indexOf('@Builder private chatHeader()', homeStart);
  assert.ok(homeStart >= 0 && homeEnd > homeStart);
  const home = index.slice(homeStart, homeEnd);
  for (const icon of ['settings', 'search', 'plus']) {
    assert.match(home, new RegExp(`AppIconButton\\(\\{ iconName: '${icon}'`));
  }
  assert.doesNotMatch(home, /Button\('⚙'/);
  assert.doesNotMatch(home, /Button\('⌕'/);
  assert.doesNotMatch(home, /Button\('＋'/);
  const buttons = home.match(/AppIconButton\(\{[^\n]+\}\)/g) || [];
  assert.equal(buttons.length, 3);
  for (const button of buttons) {
    assert.match(button, /edge: 44/);
    assert.match(button, /fillColor: this\.palette\.card/);
    assert.match(button, /lineColor: this\.palette\.line/);
    assert.match(button, /ink: this\.palette\.ink/);
  }
  assert.match(home, /iconName: 'settings'[^\n]*edge: 44, glyphSize: 21/);
  assert.match(home, /iconName: 'search'[^\n]*edge: 44, glyphSize: 21/);
  assert.match(home, /iconName: 'plus'[^\n]*edge: 44, glyphSize: 26/);
  // W87 leaves the composer attach button and other glyph buttons alone.
  assert.match(index, /Button\('＋', \{ type: ButtonType\.Circle \}\)\.width\(44\)\.height\(44\)\.fontSize\(24\)\s*\n\s*\.backgroundColor\(this\.palette\.sidebar\)/);
});
