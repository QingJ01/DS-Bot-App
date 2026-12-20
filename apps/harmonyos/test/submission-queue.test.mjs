import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { compileFunction } from 'node:vm';
const source = readFileSync(new URL('../entry/src/main/ets/network/SubmissionQueue.ts', import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, '');
const js = stripTypeScriptTypes(source, { mode: 'strip' }).replace(/^export /gm, '');
const { SubmissionQueue, MemorySubmissionJournal } = compileFunction(js + '\nreturn { SubmissionQueue, MemorySubmissionJournal };', [])();
const value = { requestId: 'r1', conversationId: 'b1', sessionId: 's1', text: 'hello' };
const owner = { serverId: 'host', deviceId: 'device' };
const error = status => Object.assign(new Error('failed'), { status });
function fixture() {
 const journal = new MemorySubmissionJournal();
 const queue = new SubmissionQueue(journal);
 const calls = [];
 const api = {
  deviceIdentity: async () => owner,
  submit: async submission => { calls.push(['submit', structuredClone(submission)]); throw error(503); },
  submission: async id => { calls.push(['lookup', id]); return { requestId: id, status: 'accepted' }; }
 };
 return { journal, queue, calls, api };
}
test('unknown send survives restart and lookup reconciles without another POST', async () => {
 const f = fixture();
 await assert.rejects(f.queue.send(f.api, value));
 assert.deepEqual((await f.journal.load()).submission, value);
 const restarted = new SubmissionQueue(f.journal);
 await restarted.restore();
 assert.equal(await restarted.retry(f.api), 'accepted');
 assert.deepEqual(f.calls.map(x => x[0]), ['submit', 'lookup']);
 assert.equal(await f.journal.load(), undefined);
});
test('only 404 permits identical replay; other lookup failures retain pending', async () => {
 for (const status of [400, 401, 403, 408, 409, 429, 500, 503]) {
  const f = fixture(); await assert.rejects(f.queue.send(f.api, value));
  f.api.submission = async () => { throw error(status); };
  await assert.rejects(f.queue.retry(f.api));
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.queue.pending.submission, value);
 }
 const f = fixture(); await assert.rejects(f.queue.send(f.api, value));
 f.api.submission = async () => { f.calls.push(['lookup','r1']); throw error(404); };
 f.api.submit = async submission => { f.calls.push(['submit', structuredClone(submission)]); return { requestId:'r1',status:'accepted' }; };
 assert.equal(await f.queue.retry(f.api),'accepted');
 assert.deepEqual(f.calls[0][1], f.calls[2][1]);
});
test('re-pairing never replays an earlier device request', async () => {
 const f = fixture(); await assert.rejects(f.queue.send(f.api, value));
 f.api.deviceIdentity = async () => ({ ...owner, deviceId: 'new-device' });
 await assert.rejects(f.queue.retry(f.api), /earlier pairing/);
 assert.equal(f.calls.length, 1);
});
test('mismatched receipt IDs and unknown status retain the original request', async () => {
 const f = fixture();
 f.api.submit = async () => ({ requestId: 'different', status: 'accepted' });
 await assert.rejects(f.queue.send(f.api, value), /invalid submission receipt/);
 assert.equal(f.queue.pending.submission.requestId,'r1');
 f.api.submission = async () => ({ requestId: 'r1',status:'unknown' });
 assert.equal(await f.queue.retry(f.api),'unknown');
 assert.ok(f.queue.pending);
});
test('persistence failure prevents sending; final-receipt persistence failure prevents a fresh send', async () => {
 const f = fixture();
 f.journal.save = async () => { throw error(500); };
 await assert.rejects(f.queue.send(f.api,value));
 assert.equal(f.calls.length,0);
 assert.ok(f.queue.pending);
 await assert.rejects(f.queue.send(f.api,value),/Resolve/);
});

