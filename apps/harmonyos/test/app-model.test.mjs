import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { compileFunction } from 'node:vm';

// Load protocol + client + appmodel with mocks injected.
const protocolJs = stripTypeScriptTypes(readFileSync(new URL('../entry/src/main/ets/network/Protocol.ts', import.meta.url), 'utf8').replace(/^import \{[\s\S]*?\} from '[^']+';\r?\n/gm, ''), { mode: 'strip' }).replace(/^export /gm, '').replace(/^import url from '@ohos.url';\r?\n/gm, '').replace(/new url\.URL/g, 'new URL');
const P = compileFunction(protocolJs + '\nreturn { MobileError, validateServerUrl, validateTlsPin, requireString, validSession, mergeMessages, applyConversationEvent, errorText };', [], {})();

function stripClient() {
  let source = readFileSync(new URL('../entry/src/main/ets/network/MobileClient.ts', import.meta.url), 'utf8');
  source = source.replace(/^import \{[\s\S]*?\} from '[^']+';\r?\n/gm, '');
  return stripTypeScriptTypes(source, { mode: 'strip' }).replace(/^export /gm, '').replace(/^import url from '@ohos.url';\r?\n/gm, '').replace(/new url\.URL/g, 'new URL');
}
const cancellationJs = stripTypeScriptTypes(readFileSync(new URL('../entry/src/main/ets/network/Cancellation.ts', import.meta.url), 'utf8'), { mode: 'strip' }).replace(/^export /gm, '').replace(/^import url from '@ohos.url';\r?\n/gm, '').replace(/new url\.URL/g, 'new URL');
Object.assign(P, compileFunction(cancellationJs + '\nreturn { CancellationController, CancellationSignal };', [])());
const Pkeys = Object.keys(P);
const C = compileFunction(stripClient() + '\nreturn { TokenStoreMemory, CacheMemory, MobileClient };', Pkeys, {})(...Pkeys.map((k) => P[k]));

function stripModel() {
  let source = readFileSync(new URL('../entry/src/main/ets/AppModel.ts', import.meta.url), 'utf8');
  source = source.replace(/^import \{[\s\S]*?\} from '[^']+';\r?\n/gm, '');
  source = source.replace(/^export interface NativeDeps[\s\S]*?\n\}\r?\n/gm, '');
  return stripTypeScriptTypes(source, { mode: 'strip' }).replace(/^export /gm, '').replace(/^import url from '@ohos.url';\r?\n/gm, '').replace(/new url\.URL/g, 'new URL');
}
const queueSource = stripTypeScriptTypes(readFileSync(new URL('../entry/src/main/ets/network/SubmissionQueue.ts', import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, ''), { mode: 'strip' }).replace(/^export /gm, '').replace(/^import url from '@ohos.url';\r?\n/gm, '').replace(/new url\.URL/g, 'new URL');
const Q = compileFunction(queueSource + '\nreturn { SubmissionQueue, MemorySubmissionJournal };', [], {})();
const imports = { ...P, ...C, ...Q };
const M = compileFunction(stripModel() + '\nreturn { initialState, AppModel };', Object.keys(imports), {})(...Object.values(imports));

const origin = 'https://bridge.example:8788';
const identity = { protocolVersion: 1, serverId: 'server-one', name: 'Desk' };
const session = { accessToken: 'access', refreshToken: 'refresh', deviceId: 'phone', serverId: 'server-one', expiresAt: Date.now() + 3600000 };
const target = { conversationId: 'bot/one', sessionId: 'session-one', revision: 'r1' };

function response(status, value) {
  return { status, ok: status >= 200 && status < 300, headers: {},
    text: async () => JSON.stringify(value), json: async () => value, blob: async () => ({}) };
}

function fixture() {
  const steps = [];
  const sockets = [];
  const transport = {
    async fetch(url, options) {
      const step = steps.shift();
      assert.ok(step, 'Unexpected ' + options.method + ' ' + url);
      assert.equal(url, origin + '/mobile/v1' + step.path);
      assert.equal(options.method, step.method);
      if (step.error) throw step.error;
      return response(step.status ?? 200, step.result ?? {});
    },
  };
  const deps = {
    transport,
    connectSocket: (url, handlers) => { const h = { handlers, sent: [], closed: false, send(t) { this.sent.push(t); }, close() { this.closed = true; } }; sockets.push(h); return h; },
    tokenStore: new C.TokenStoreMemory(),
    cache: new C.CacheMemory(),
    requestId: () => 'request-fixed',
  };
  let updates = 0;
  const model = new M.AppModel(() => { updates++; });
  model.configure(deps);
  const s = model.state;
  s.host = origin; s.serverId = 'server-one';
  function expect(method, path, result, options = {}) { steps.push({ method, path, result, ...options }); }
  return { model, s, expect, sockets, get updates() { return updates; } };
}

test('initialState has empty safe defaults', () => {
  const s = M.initialState();
  assert.equal(s.approved, false);
  assert.equal(s.draft, '');
  assert.deepEqual(s.conversations, []);
});

test('pair flow: info verifies identity, pair sets claim, approval enables chat', async () => {
  const f = fixture();
  f.expect('GET', '/info', identity);
  await f.model.info();
  assert.equal(f.s.serverName, 'Desk');
  f.expect('POST', '/pairings', { claimToken: 'claim', requestId: 'r' });
  f.s.code = '123456';
  await f.model.pair();
  assert.equal(f.s.paired, true);
  assert.equal(f.s.claimToken, 'claim');
  f.expect('POST', '/pairings/complete', session);
  await f.model.checkApproval();
  assert.equal(f.s.approved, true);
});

test('refresh loads conversations and select loads history', async () => {
  const f = fixture();
  f.expect('GET', '/info', identity);
  await f.model.info();
  f.expect('POST', '/pairings/complete', session);
  f.s.claimToken = 'claim';
  await f.model.checkApproval();
  const conv = { id: 'bot/one', kind: 'bot', name: 'Bot One', sessionId: 'session-one' };
  f.expect('GET', '/conversations', { conversations: [conv] });
  await f.model.refresh();
  assert.deepEqual(f.s.conversations, [conv]);
  f.expect('GET', '/conversations', { conversations: [conv] });
  f.expect('GET', '/conversations/bot%2Fone/messages', { messages: [{ id: 'm1', sessionId: 'session-one', seq: 1, role: 'user', text: 'hi', createdAt: 1 }], cursor: null, sessionId: 'session-one' });
  await f.model.select(conv);
  assert.equal(f.s.history.length, 1);
  assert.equal(f.s.selectedId, 'bot/one');
});

test('send creates requestId, posts submission and clears draft on accepted', async () => {
  const f = fixture();
  f.expect('GET', '/info', identity);
  await f.model.info();
  f.expect('POST', '/pairings/complete', session);
  f.s.claimToken = 'claim';
  await f.model.checkApproval();
  f.s.selectedId = 'bot/one';
  f.s.draft = 'Hello';
  f.expect('GET', '/conversations/bot%2Fone/target', target);
  f.expect('POST', '/submissions', { requestId: 'request-fixed', status: 'accepted' });
  await f.model.send();
  assert.equal(f.s.draft, '');
  assert.match(f.s.status, /accepted/);
});

test('send keeps draft on rejected and marks pending on uncertain', async () => {
  const f = fixture();
  f.expect('GET', '/info', identity);
  await f.model.info();
  f.expect('POST', '/pairings/complete', session);
  f.s.claimToken = 'claim';
  await f.model.checkApproval();
  f.s.selectedId = 'bot/one';
  f.s.draft = 'Hello';
  f.expect('GET', '/conversations/bot%2Fone/target', target);
  f.expect('POST', '/submissions', { requestId: 'request-fixed', status: 'rejected' });
  await f.model.send();
  assert.equal(f.s.draft, 'Hello');
  f.expect('GET', '/conversations/bot%2Fone/target', target);
  f.expect('POST', '/submissions', undefined, { error: new Error('offline') });
  await f.model.send();
  assert.equal(f.s.pending, true);
});

test('startStream injects delta events into history', async () => {
  const f = fixture();
  f.expect('GET', '/info', identity);
  await f.model.info();
  f.expect('POST', '/pairings/complete', session);
  f.s.claimToken = 'claim';
  await f.model.checkApproval();
  f.s.selectedId = 'bot/one';
  f.model.startStream();
  await new Promise((r) => setImmediate(r));
  f.sockets[0].handlers.onOpen();
  f.sockets[0].handlers.onMessage(JSON.stringify({ type: 'delta', sessionId: 'session-one', attemptId: 'a', text: 'Hi', index: 0 }));
  assert.equal(f.s.history.length, 1);
  assert.equal(f.s.history[0].text, 'Hi');
  f.sockets[0].handlers.onMessage(JSON.stringify({ type: 'delta', sessionId: 'session-one', attemptId: 'a', text: 'Hello', index: 1 }));
  assert.equal(f.s.history[0].text, 'Hello');
  f.model.stopStream();
});

test('disconnect resets state and stops stream', async () => {
  const f = fixture();
  f.expect('GET', '/info', identity);
  await f.model.info();
  assert.equal(f.s.serverName, 'Desk');
  f.model.disconnect();
  assert.equal(f.s.approved, false);
  assert.equal(f.s.serverName, '');
  assert.ok(f.updates > 0);
});



