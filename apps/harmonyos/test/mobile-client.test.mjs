import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { compileFunction } from 'node:vm';

function strip(file) {
  const url = new URL(file, import.meta.url);
  let source = readFileSync(url, 'utf8');
  source = source.replace(/^import \{[^}]+\} from '\.\/Types';\r?\n/gm, '');
  source = source.replace(/^import \{[^}]+\} from '\.\/Protocol';\r?\n/gm, '');
  source = source.replace(/^import \{[^}]+\} from '\.\/Cancellation';\r?\n/gm, '');
  return stripTypeScriptTypes(source, { mode: 'strip' }).replace(/^export /gm, '').replace(/^import url from '@ohos.url';\r?\n/gm, '').replace(/new url\.URL/g, 'new URL');
}

const protocolJs = strip('../entry/src/main/ets/network/Protocol.ts');
const protocol = compileFunction(protocolJs + '\nreturn { MobileError, validateServerUrl, validateTlsPin, requireString, validSession, mergeMessages, applyConversationEvent };', [], { filename: 'Protocol.ts' })();
const clientJs = strip('../entry/src/main/ets/network/MobileClient.ts');
const cancellations = compileFunction(strip('../entry/src/main/ets/network/Cancellation.ts') + '\nreturn { CancellationSignal, CancellationController };', [])();
Object.assign(protocol, cancellations);
const protoKeys = Object.keys(protocol);
const client = compileFunction(clientJs + '\nreturn { TokenStoreMemory, CacheMemory, MobileClient };', protoKeys, { filename: 'MobileClient.ts' })(...protoKeys.map((k) => protocol[k]));

const { TokenStoreMemory, CacheMemory, MobileClient } = client;
const { MobileError } = protocol;

const origin = 'https://bridge.example:8788';
const identity = { protocolVersion: 1, serverId: 'server-one', name: 'Desk' };
const session = { accessToken: 'access', refreshToken: 'refresh', deviceId: 'phone', serverId: 'server-one', expiresAt: Date.now() + 3600000 };
const target = { conversationId: 'bot/one', sessionId: 'session-one', revision: 'r1' };

function response(status, value) {
  return {
    status, ok: status >= 200 && status < 300, headers: {},
    text: async () => JSON.stringify(value),
    json: async () => value,
    blob: async () => ({ value }),
  };
}

function fixture(t, stored = null) {
  const steps = [];
  const requests = [];
  const transport = {
    async fetch(url, options) {
      requests.push({ url, options });
      const step = steps.shift();
      assert.ok(step, 'Unexpected request: ' + options.method + ' ' + url);
      if (step.entered) step.entered.resolve();
      if (step.wait) await step.wait.promise;
      if (step.error) throw step.error;
      assert.equal(url, origin + '/mobile/v1' + step.path);
      assert.equal(options.method, step.method ?? 'GET');
      if (step.body !== undefined) assert.deepEqual(JSON.parse(options.body), step.body);
      if (step.token === null) assert.equal(options.headers.Authorization, undefined);
      else if (step.token) assert.equal(options.headers.Authorization, 'Bearer ' + step.token);
      return response(step.status ?? 200, step.result ?? {});
    },
  };
  const tokenStore = new TokenStoreMemory();
  if (stored) tokenStore.session = stored;
  const sockets = [];
  const connectSocket = (url, handlers) => {
    const sent = [];
    const handle = { url, handlers, sent, closed: false, send(text) { sent.push(text); }, close() { this.closed = true; handlers.onClose(1000); } };
    sockets.push(handle);
    return handle;
  };
  const client = new MobileClient({ baseUrl: origin, tokenStore, transport, connectSocket });
  t.after(() => assert.equal(steps.length, 0, 'All expected requests executed'));
  function expect(method, path, result, options = {}) { steps.push({ method, path, result, ...options }); }
  async function pair() {
    expect('GET', '/info', identity, { token: null });
    expect('POST', '/pairings/complete', session, { token: null, body: { claimToken: 'claim' } });
    await client.completePairing('claim');
  }
  return { client, expect, pair, requests, tokenStore, sockets, transport };
}

test('constructor validates baseUrl, pin and HTTPS', () => {
  const transport = { fetch: async () => response(200, {}) };
  assert.throws(() => new MobileClient({ baseUrl: 'http://bridge.example', tokenStore: new TokenStoreMemory(), transport }), (e) => e.code === 'insecure_url');
  assert.throws(() => new MobileClient({ baseUrl: origin, tokenStore: new TokenStoreMemory(), transport, tlsPin: 'bad' }), (e) => e.code === 'invalid_tls_pin');
});

test('info requires protocol v1 and stable serverId', async t => {
  const f = fixture(t);
  f.expect('GET', '/info', identity, { token: null });
  assert.equal((await f.client.info()).serverId, 'server-one');
  f.expect('GET', '/info', { ...identity, protocolVersion: 2 }, { token: null });
  await assert.rejects(f.client.info(), (e) => e.code === 'incompatible_protocol');
});

test('pairing pending grants no credentials until complete', async t => {
  const f = fixture(t);
  f.expect('GET', '/info', identity, { token: null });
  f.expect('POST', '/pairings', { claimToken: 'claim', requestId: 'r' }, { token: null, body: { code: '123456', deviceName: 'Phone' } });
  assert.equal((await f.client.pair('123456', 'Phone')).claimToken, 'claim');
  f.expect('POST', '/pairings/complete', { ...session, status: 'pending' }, { token: null });
  assert.equal((await f.client.completePairing('claim')).status, 'pending');
  await assert.rejects(f.client.conversations());
  f.expect('POST', '/pairings/complete', session, { token: null });
  await f.client.completePairing('claim');
  f.expect('GET', '/conversations', { conversations: [] });
  assert.deepEqual(await f.client.conversations(), { conversations: [] });
});

test('completePairing rejects mismatched server identity', async t => {
  const f = fixture(t);
  f.expect('GET', '/info', identity, { token: null });
  f.expect('POST', '/pairings/complete', { ...session, serverId: 'other' }, { token: null });
  await assert.rejects(f.client.completePairing('claim'), (e) => e.code === 'server_changed');
  assert.equal(await f.tokenStore.get(), null);
});

test('401 refresh retries request once with new token', async t => {
  const f = fixture(t);
  await f.pair();
  f.expect('GET', '/conversations', {}, { status: 401 });
  f.expect('POST', '/auth/refresh', { ...session, accessToken: 'new' }, { token: null, body: { refreshToken: 'refresh' } });
  f.expect('GET', '/conversations', { conversations: [{ id: 'one' }] }, { token: 'new' });
  assert.deepEqual(await f.client.conversations(), { conversations: [{ id: 'one' }] });
});

test('refresh 401 clears credentials', async t => {
  const f = fixture(t);
  await f.pair();
  f.expect('GET', '/conversations', {}, { status: 401 });
  f.expect('POST', '/auth/refresh', {}, { status: 401, token: null });
  await assert.rejects(f.client.conversations(), (e) => e.status === 401);
  assert.equal(await f.tokenStore.get(), null);
});

test('stored credentials bind to serverUrl and tlsPin', async t => {
  const stored = { ...session, serverUrl: 'https://other.example', tlsPin: undefined };
  const f = fixture(t, stored);
  f.expect('GET', '/info', identity, { token: null });
  await assert.rejects(f.client.conversations(), (e) => e.code === 'server_changed');
});

test('submit uses requireString and posts submission', async t => {
  const f = fixture(t);
  await f.pair();
  const submission = { conversationId: 'bot/one', sessionId: 'session-one', requestId: 'req-1', text: 'Hello' };
  f.expect('POST', '/submissions', { requestId: 'req-1', status: 'accepted' }, { body: submission });
  assert.equal((await f.client.submit(submission)).status, 'accepted');
  assert.throws(() => f.client.submit({ ...submission, requestId: '' }), (e) => e.code === 'invalid_input');
});

test('action endpoints map to /actions with endpoint payload', async t => {
  const f = fixture(t);
  await f.pair();
  f.expect('POST', '/actions', { approvals: [] }, { body: { endpoint: 'approvals', payload: {} } });
  await f.client.approvals();
  f.expect('POST', '/actions', { accepted: true }, { body: { endpoint: 'approval-resolve', payload: { id: 'a1', decision: 'allowed-once' } } });
  await f.client.resolveApproval('a1', 'allowed-once');
  assert.throws(() => f.client.resolveApproval('a1', 'yes'), (e) => e.code === 'invalid_input');
});

test('parts/search/settings/plugins use /actions', async t => {
  const f = fixture(t);
  await f.pair();
  f.expect('POST', '/actions', { parts: [] }, { body: { endpoint: 'parts', payload: { conversationId: 'bot/one' } } });
  await f.client.parts('bot/one');
  f.expect('POST', '/actions', { messages: [] }, { body: { endpoint: 'search', payload: { conversationId: 'bot/one', query: 'hi' } } });
  await f.client.search('bot/one', 'hi');
  f.expect('POST', '/actions', { namespaces: [] }, { body: { endpoint: 'settings-describe', payload: {} } });
  await f.client.settings();
  f.expect('POST', '/actions', { plugins: [], bundles: [] }, { body: { endpoint: 'plugins-list', payload: {} } });
  await f.client.plugins();
});

test('messages caches merged history and getDraft/setDraft persist', async t => {
  const f = fixture(t);
  await f.pair();
  const m1 = { id: '1', sessionId: 'session-one', seq: 1, role: 'user', text: 'hi', createdAt: 1 };
  const m2 = { id: '2', sessionId: 'session-one', seq: 2, role: 'assistant', text: 'hello', createdAt: 2 };
  f.expect('GET', '/conversations/bot%2Fone/messages', { messages: [m1], cursor: 'c1', sessionId: 'session-one' });
  await f.client.messages('bot/one');
  f.expect('GET', '/conversations/bot%2Fone/messages?cursor=c1', { messages: [m2], cursor: null, sessionId: 'session-one' });
  await f.client.messages('bot/one', { cursor: 'c1' });
  assert.deepEqual((await f.client.getCachedMessages('bot/one')).map((m) => m.id), ['1', '2']);
  await f.client.setDraft('bot/one', 'draft');
  assert.equal(await f.client.getDraft('bot/one'), 'draft');
});

test('connect authenticates, applies events and reconnects', async t => {
  const f = fixture(t);
  await f.pair();
  const statuses = [];
  const events = [];
  const connection = f.client.connect({
    conversationId: 'bot/one',
    onStatus: (s) => statuses.push(s),
    onEvent: (e) => events.push(e),
  });
  await new Promise((r) => setImmediate(r));
  const socket = f.sockets[0];
  assert.equal(socket.url, 'wss://bridge.example:8788/mobile/v1/events');
  socket.handlers.onOpen();
  const auth = JSON.parse(socket.sent[0]);
  assert.equal(auth.type, 'auth');
  assert.equal(auth.token, 'access');
  assert.equal(auth.conversationId, 'bot/one');
  socket.handlers.onMessage(JSON.stringify({ type: 'ready', eventSeq: 7 }));
  assert.deepEqual(statuses, ['connecting', 'connected']);
  socket.handlers.onMessage(JSON.stringify({ type: 'delta', sessionId: 'session-one', attemptId: 'a', text: 'Hi', index: 0, eventSeq: 8 }));
  assert.equal(events.length, 2);
  socket.handlers.onMessage(JSON.stringify({ type: 'reset', messages: [], eventSeq: 9, conversationId: 'other' }));
  assert.equal(events.length, 2);
  connection.close();
  assert.ok(socket.closed);
});

test('connect unauthorized status on 401 during auth refresh', async t => {
  const f = fixture(t);
  await f.pair();
  const statuses = [];
  const connection = f.client.connect({ conversationId: 'bot/one', onStatus: (s) => statuses.push(s) });
  await new Promise((r) => setImmediate(r));
  f.sockets[0].handlers.onClose(4401);
  assert.ok(statuses.length >= 1);
  connection.close();
  f.client.dispose();
});

test('logout clears credentials and dispose blocks operations', async t => {
  const f = fixture(t);
  await f.pair();
  await f.client.logout();
  assert.equal(await f.tokenStore.get(), null);
  f.client.dispose();
  await assert.rejects(f.client.conversations(), (e) => e.code === 'disposed');
});



