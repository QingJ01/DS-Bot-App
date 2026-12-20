import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const esbuild = require('../../../ds-bot/node_modules/esbuild');
const source = fs.readFileSync(new URL('../entry/src/main/ets/components/CharacterAvatar.ets', import.meta.url), 'utf8');
const start = source.indexOf('  private paint(');
const end = source.indexOf('\n  build()', start);
assert.ok(start >= 0 && end > start);
const method = source.slice(start, end).replace('private paint(', 'paint(');
const compiled = esbuild.transformSync(`class Subject { ${method} }; globalThis.Subject = Subject;`, { loader: 'ts' }).code;

test('the actual paint method fits the 100-unit artwork to avatar pixels at each screen density', () => {
  for (const density of [1, 2, 3.5, 4]) {
    for (const edge of [36, 44, 100]) {
      const calls = [];
      const sandbox = {
        LengthMetricsUnit: { PX: 'px' },
        Path2D: class { constructor(path, unit) { calls.push(['path', path, unit]); } },
      };
      vm.runInNewContext(compiled, sandbox);
      const subject = new sandbox.Subject();
      subject.edge = edge;
      subject.look = { color: 'blue' };
      subject.getUIContext = () => ({ vp2px: (value) => value * density });
      subject.context = {
        clearRect: (...args) => calls.push(['clear', ...args]),
        save() {}, restore() {},
        scale: (...args) => calls.push(['scale', ...args]),
        fill: (...args) => calls.push(['fill', ...args]),
      };
      subject.paint({ body: 'body', shade: 'shade', light: 'light', eyes: [], paints: [] }, '#3964FE');
      assert.deepEqual(calls.find(call => call[0] === 'clear'), ['clear', 0, 0, edge * density, edge * density]);
      assert.deepEqual(calls.find(call => call[0] === 'scale'), ['scale', edge * density / 100, edge * density / 100]);
      assert.equal(calls.filter(call => call[0] === 'path').length, 3);
      assert.ok(calls.filter(call => call[0] === 'path').every(call => call[2] === 'px'));
    }
  }
});
