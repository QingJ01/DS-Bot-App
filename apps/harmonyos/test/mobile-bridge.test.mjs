import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { compileFunction } from 'node:vm';

assert.equal(typeof stripTypeScriptTypes, 'function', 'Node with node:module.stripTypeScriptTypes is required');
const sourceUrl = new URL('../entry/src/main/ets/network/MobileBridge.ets', import.meta.url);
const source = readFileSync(sourceUrl, 'utf8');
const kitImports = /^import \{ (rcp|util) \} from '@kit\.(RemoteCommunicationKit|ArkTS)';\r?\n/gm;
assert.equal([...source.matchAll(kitImports)].length, 2);
const javascript = stripTypeScriptTypes(source.replace(kitImports, ''), { mode: 'strip' })
  .replace('export class MobileBridge', 'class MobileBridge');
const loadBridge = compileFunction(`${javascript}\nreturn MobileBridge;`, ['rcp', 'util'], { filename: sourceUrl.pathname });
const origin = 'https://bridge.example:8788';
const identity = { protocolVersion: 1, serverId: 'server-one' };
const session = { accessToken: 'mock-access', refreshToken: 'mock-refresh', deviceId: 'phone-one', serverId: identity.serverId };
const conversationId = 'bot/one';
const targetPath = '/conversations/bot%2Fone/target';
const target = { conversationId, sessionId: 'session-one' };
const requestId = '00000000-0000-4000-8000-000000000001';
const accepted = { requestId, status: 'accepted' };

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function fixture(t) {
  const steps = [];
  const requests = [];
  const configurations = [];
  const uuidArguments = [];
  let closes = 0;
  class Request {
    constructor(url, method, headers, body) {
      Object.assign(this, { url, method, headers, body });
    }
  }
  const transport = {
    async fetch(request) {
      requests.push(request);
      const step = steps.shift();
      assert.ok(step, `Unexpected request: ${request.method} ${request.url}`);
      assert.equal(request.method, step.method);
      assert.equal(request.url, `${origin}/mobile/v1${step.path}`);
      assert.equal(request.configuration.transfer.autoRedirect, false);
      assert.equal(request.headers.Accept, 'application/json');
      assert.equal(request.headers.Authorization, step.token === null ? undefined : `Bearer ${step.token ?? session.accessToken}`);
      if (request.body !== undefined) assert.equal(request.headers['Content-Type'], 'application/json');
      if (step.body !== undefined) assert.deepEqual(JSON.parse(request.body), step.body);
      if (step.entered) step.entered.resolve();
      if (step.wait) await step.wait.promise;
      if (step.error) throw step.error;
      return { statusCode: step.status ?? 200, toJSON: () => step.result };
    },
    close() { closes += 1; }
  };
  const MobileBridge = loadBridge({ Request, createSession(configuration) { configurations.push(configuration); return transport; } }, {
    generateRandomUUID(...args) { uuidArguments.push(args); return requestId; }
  });
  const bridge = new MobileBridge(origin, identity.serverId);
  t.after(() => { assert.equal(steps.length, 0, 'All expected requests must execute'); });
  function expect(method, path, result, options = {}) { steps.push({ method, path, result, ...options }); }
  async function pair() {
    expect('GET', '/info', identity, { token: null });
    expect('POST', '/pairings/complete', session, { token: null, body: { claimToken: 'mock-claim' } });
    assert.equal(await bridge.completePairing('mock-claim'), true);
  }
  async function uncertain() {
    expect('GET', targetPath, target);
    expect('POST', '/submissions', undefined, { error: new Error('Lost acknowledgement') });
    await assert.rejects(bridge.send(conversationId, 'One message'), /Lost acknowledgement/);
    assert.equal(bridge.hasPending(), true);
    return JSON.parse(requests.at(-1).body);
  }
  return { bridge, MobileBridge, expect, pair, uncertain, requests, configurations, uuidArguments, get closes() { return closes; } };
}

test('rejects non-HTTPS origins, URL decorations and missing identity before opening transport', t => {
  const f = fixture(t);
  const before = f.configurations.length;
  for (const url of ['http://bridge.example', 'https://user@bridge.example', 'https://bridge.example/path',
    'https://bridge.example?query=1', 'https://bridge.example#fragment', '//bridge.example', 'https://', ' https://bridge.example']) {
    assert.throws(() => new f.MobileBridge(url, identity.serverId), /trusted HTTPS/);
  }
  for (const id of ['', '   ']) assert.throws(() => new f.MobileBridge(origin, id), /trusted HTTPS/);
  assert.equal(f.configurations.length, before);
  assert.equal(f.requests.length, 0);
});

test('disables redirects for the session and each request, and normalizes the trailing slash', async t => {
  const f = fixture(t);
  const bridge = new f.MobileBridge(`${origin}/`, identity.serverId);
  for (const config of f.configurations) {
    assert.deepEqual(config, { requestConfiguration: { transfer: { autoRedirect: false, timeout: { connectMs: 15000, transferMs: 45000 } } } });
  }
  f.expect('GET', '/info', identity, { token: null });
  assert.deepEqual(await bridge.info(), identity);
  f.expect('POST', '/pairings', { claimToken: 'mock-claim' }, { token: null, body: { code: '123456', deviceName: 'Mock phone' } });
  assert.deepEqual(await bridge.pair('123456', 'Mock phone'), { claimToken: 'mock-claim' });
  assert.equal(f.requests.length, 2);
});

for (const info of [{ ...identity, serverId: 'other-server' }, { ...identity, protocolVersion: 2 }]) {
  for (const operation of ['pair', 'completePairing']) {
    test(`${operation} rejects mismatched info ${JSON.stringify(info)} without pairing or authorization`, async t => {
      const f = fixture(t);
      f.expect('GET', '/info', info, { token: null });
      await assert.rejects(f.bridge[operation]('mock-claim', 'Mock phone'), /identity or protocol/);
      await assert.rejects(f.bridge.conversations(), /Pair this phone first/);
      assert.equal(f.requests.length, 1);
    });
  }
}

test('pending pairing grants no authorization, even with credential-shaped fields', async t => {
  const f = fixture(t);
  f.expect('GET', '/info', identity, { token: null });
  f.expect('POST', '/pairings/complete', { ...session, status: 'pending' }, { token: null });
  assert.equal(await f.bridge.completePairing('mock-claim'), false);
  await assert.rejects(f.bridge.conversations(), /Pair this phone first/);
  f.expect('POST', '/pairings/complete', session, { token: null });
  assert.equal(await f.bridge.completePairing('mock-claim'), true);
  f.expect('GET', '/conversations', { conversations: [] });
  assert.deepEqual(await f.bridge.conversations(), []);
});

test('pairing credentials for another server cannot authorize requests', async t => {
  const f = fixture(t);
  f.expect('GET', '/info', identity, { token: null });
  f.expect('POST', '/pairings/complete', { ...session, serverId: 'other-server' }, { token: null });
  await assert.rejects(f.bridge.completePairing('mock-claim'), /does not match/);
  await assert.rejects(f.bridge.conversations(), /Pair this phone first/);
  assert.equal(f.requests.length, 2);
});

for (const changed of [{ deviceId: 'other-phone' }, { serverId: 'other-server' }]) {
  test(`refresh identity mismatch ${JSON.stringify(changed)} clears credentials without replay`, async t => {
    const f = fixture(t);
    await f.pair();
    f.expect('GET', '/conversations', {}, { status: 401 });
    f.expect('POST', '/auth/refresh', { ...session, accessToken: 'new-access', ...changed }, {
      token: null, body: { refreshToken: session.refreshToken }
    });
    await assert.rejects(f.bridge.conversations(), /Pair this phone again/);
    const count = f.requests.length;
    await assert.rejects(f.bridge.conversations(), /Pair this phone first/);
    assert.equal(f.requests.length, count);
  });
}

test('valid refresh retries the original request with the new access token exactly once', async t => {
  const f = fixture(t);
  await f.pair();
  f.expect('GET', '/conversations', {}, { status: 401 });
  f.expect('POST', '/auth/refresh', { ...session, accessToken: 'new-access' }, { token: null, body: { refreshToken: session.refreshToken } });
  f.expect('GET', '/conversations', { conversations: [{ id: 'one' }] }, { token: 'new-access' });
  assert.deepEqual(await f.bridge.conversations(), [{ id: 'one' }]);
});

test('uncertain send retains its payload and requestId; retry queries before a 404 permits resend', async t => {
  const f = fixture(t);
  await f.pair();
  const submission = await f.uncertain();
  assert.deepEqual(submission, { requestId, ...target, text: 'One message' });
  await assert.rejects(f.bridge.send(conversationId, 'Another message'), /pending submission/);
  assert.deepEqual(f.uuidArguments, [[true]]);
  f.expect('GET', `/submissions/${requestId}`, {}, { status: 404 });
  f.expect('POST', '/submissions', accepted, { body: submission });
  const count = f.requests.length;
  assert.equal(await f.bridge.retryPending(), 'accepted');
  assert.deepEqual(f.requests.slice(count).map(request => request.method), ['GET', 'POST']);
  assert.equal(f.requests.at(-1).body, f.requests[count - 1].body);
  assert.equal(f.uuidArguments.length, 1);
  assert.equal(f.bridge.hasPending(), false);
});

for (const status of [400, 401, 403, 409, 429, 500, 503]) {
  test(`receipt lookup HTTP ${status} retains pending and never resends`, async t => {
    const f = fixture(t);
    await f.pair();
    await f.uncertain();
    f.expect('GET', `/submissions/${requestId}`, {}, { status });
    if (status === 401) f.expect('POST', '/auth/refresh', {}, { status: 401, token: null });
    const count = f.requests.length;
    await assert.rejects(f.bridge.retryPending(), /could not be reconciled/);
    assert.equal(f.bridge.hasPending(), true);
    assert.equal(f.requests.slice(count).filter(request => request.url.endsWith('/submissions') && request.method === 'POST').length, 0);
    assert.equal(f.uuidArguments.length, 1);
  });
}

test('receipt lookup transport failure retains pending without resend', async t => {
  const f = fixture(t);
  await f.pair();
  await f.uncertain();
  f.expect('GET', `/submissions/${requestId}`, undefined, { error: new Error('Offline') });
  await assert.rejects(f.bridge.retryPending(), /could not be reconciled/);
  assert.equal(f.bridge.hasPending(), true);
});

test('an existing accepted receipt resolves uncertainty without resending', async t => {
  const f = fixture(t);
  await f.pair();
  await f.uncertain();
  f.expect('GET', `/submissions/${requestId}`, accepted);
  const count = f.requests.length;
  assert.equal(await f.bridge.retryPending(), 'accepted');
  assert.equal(f.requests.length, count + 1);
  assert.equal(f.bridge.hasPending(), false);
  await assert.rejects(f.bridge.retryPending(), /no pending submission/);
});

for (const phase of ['send', 'retry']) {
  test(`${phase} receipt with another requestId retains pending for reconciliation`, async t => {
    const f = fixture(t);
    await f.pair();
    if (phase === 'send') {
      f.expect('GET', targetPath, target);
      f.expect('POST', '/submissions', { ...accepted, requestId: 'other-request' });
      await assert.rejects(f.bridge.send(conversationId, 'One message'), /invalid receipt/);
    } else {
      await f.uncertain();
      f.expect('GET', `/submissions/${requestId}`, { ...accepted, requestId: 'other-request' });
      await assert.rejects(f.bridge.retryPending(), /could not be reconciled/);
    }
    assert.equal(f.bridge.hasPending(), true);
    f.expect('GET', `/submissions/${requestId}`, accepted);
    assert.equal(await f.bridge.retryPending(), 'accepted');
    assert.equal(f.bridge.hasPending(), false);
    assert.equal(f.uuidArguments.length, 1);
  });
}

for (const phase of ['send', 'retry']) {
  test(`${phase} unknown host receipt must retain pending`, async t => {
    const f = fixture(t);
    await f.pair();
    if (phase === 'send') {
      f.expect('GET', targetPath, target);
      f.expect('POST', '/submissions', { requestId, status: 'unknown' });
      assert.equal(await f.bridge.send(conversationId, 'One message'), 'unknown');
    } else {
      await f.uncertain();
      f.expect('GET', `/submissions/${requestId}`, { requestId, status: 'unknown' });
      assert.equal(await f.bridge.retryPending(), 'unknown');
    }
    assert.equal(f.bridge.hasPending(), true);
  });
}

for (const phase of ['send', 'retry', 'resend']) {
  test(`${phase} rejected receipt clears pending and returns rejected`, async t => {
    const f = fixture(t);
    await f.pair();
    const rejected = { requestId, status: 'rejected' };
    if (phase === 'send') {
      f.expect('GET', targetPath, target);
      f.expect('POST', '/submissions', rejected);
      assert.equal(await f.bridge.send(conversationId, 'Keep this draft'), 'rejected');
    } else {
      const submission = await f.uncertain();
      f.expect('GET', `/submissions/${requestId}`, phase === 'retry' ? rejected : {}, phase === 'retry' ? {} : { status: 404 });
      if (phase === 'resend') f.expect('POST', '/submissions', rejected, { body: submission });
      assert.equal(await f.bridge.retryPending(), 'rejected');
    }
    assert.equal(f.bridge.hasPending(), false);
    await assert.rejects(f.bridge.retryPending(), /no pending submission/);
  });
}

for (const status of ['', 'pending', 'complete', 'ACCEPTED', null, 1, true, {}, ['accepted']]) {
  for (const phase of ['send', 'retry']) {
    test(`${phase} invalid receipt status ${JSON.stringify(status)} retains pending`, async t => {
      const f = fixture(t);
      await f.pair();
      if (phase === 'send') {
        f.expect('GET', targetPath, target);
        f.expect('POST', '/submissions', { requestId, status });
        await assert.rejects(f.bridge.send(conversationId, 'One message'), /invalid receipt/);
      } else {
        await f.uncertain();
        f.expect('GET', `/submissions/${requestId}`, { requestId, status });
        await assert.rejects(f.bridge.retryPending(), /could not be reconciled/);
      }
      assert.equal(f.bridge.hasPending(), true);
      f.expect('GET', `/submissions/${requestId}`, accepted);
      assert.equal(await f.bridge.retryPending(), 'accepted');
      assert.equal(f.bridge.hasPending(), false);
    });
  }
}

for (const text of ['', '   ', 'x'.repeat(100001)]) {
  test(`invalid message length ${text.length} fails before target lookup or pending allocation`, async t => {
    const f = fixture(t);
    await f.pair();
    const count = f.requests.length;
    await assert.rejects(f.bridge.send(conversationId, text), /1 to 100000 characters/);
    assert.equal(f.requests.length, count);
    assert.equal(f.uuidArguments.length, 0);
    assert.equal(f.bridge.hasPending(), false);
  });
}

test('send accepts exactly 100000 characters without changing the payload', async t => {
  const f = fixture(t);
  await f.pair();
  const text = 'x'.repeat(100000);
  f.expect('GET', targetPath, target);
  f.expect('POST', '/submissions', accepted, { body: { requestId, ...target, text } });
  assert.equal(await f.bridge.send(conversationId, text), 'accepted');
  assert.equal(f.bridge.hasPending(), false);
});

for (const status of [400, 403, 404, 409, 413, 422, 408, 429, 500, 503]) {
  for (const phase of ['send', 'resend']) {
    test(`${phase} submission HTTP ${status} ${status < 500 && status !== 408 && status !== 429 ? 'clears' : 'retains'} pending`, async t => {
      const f = fixture(t);
      await f.pair();
      if (phase === 'send') {
        f.expect('GET', targetPath, target);
      } else {
        await f.uncertain();
        f.expect('GET', `/submissions/${requestId}`, {}, { status: 404 });
      }
      f.expect('POST', '/submissions', {}, { status });
      await assert.rejects(phase === 'send' ? f.bridge.send(conversationId, 'Keep this draft') : f.bridge.retryPending(), /request failed/);
      assert.equal(f.bridge.hasPending(), status >= 500 || status === 408 || status === 429);
    });
  }
}

for (const failure of ['offline', 408, 429, 500, 503]) {
  test(`refresh failure ${failure} preserves credentials for retry recovery`, async t => {
    const f = fixture(t);
    await f.pair();
    f.expect('GET', '/conversations', {}, { status: 401 });
    f.expect('POST', '/auth/refresh', {}, {
      token: null, body: { refreshToken: session.refreshToken },
      ...(failure === 'offline' ? { error: new Error('Offline') } : { status: failure })
    });
    await assert.rejects(f.bridge.conversations(), /could not be refreshed/);
    f.expect('GET', '/conversations', {}, { status: 401 });
    f.expect('POST', '/auth/refresh', { ...session, accessToken: 'recovered-access' }, {
      token: null, body: { refreshToken: session.refreshToken }
    });
    f.expect('GET', '/conversations', { conversations: [{ id: 'recovered' }] }, { token: 'recovered-access' });
    assert.deepEqual(await f.bridge.conversations(), [{ id: 'recovered' }]);
  });
}

for (const status of [401, 403]) {
  test(`refresh HTTP ${status} clears credentials`, async t => {
    const f = fixture(t);
    await f.pair();
    f.expect('GET', '/conversations', {}, { status: 401 });
    f.expect('POST', '/auth/refresh', {}, { status, token: null });
    await assert.rejects(f.bridge.conversations(), /Pair this phone again/);
    const count = f.requests.length;
    await assert.rejects(f.bridge.conversations(), /Pair this phone first/);
    assert.equal(f.requests.length, count);
  });
}

for (const status of [401, 403]) {
  test(`submission refresh HTTP ${status} clears pending and credentials`, async t => {
    const f = fixture(t);
    await f.pair();
    f.expect('GET', targetPath, target);
    f.expect('POST', '/submissions', {}, { status: 401 });
    f.expect('POST', '/auth/refresh', {}, { status, token: null });
    await assert.rejects(f.bridge.send(conversationId, 'Keep this draft'), /Pair this phone again/);
    assert.equal(f.bridge.hasPending(), false);
    await assert.rejects(f.bridge.conversations(), /Pair this phone first/);
  });
}

test('transient refresh failure during submission preserves pending for receipt recovery', async t => {
  const f = fixture(t);
  await f.pair();
  f.expect('GET', targetPath, target);
  f.expect('POST', '/submissions', {}, { status: 401 });
  f.expect('POST', '/auth/refresh', {}, { status: 503, token: null });
  await assert.rejects(f.bridge.send(conversationId, 'One message'), /could not be refreshed/);
  assert.equal(f.bridge.hasPending(), true);
  f.expect('GET', `/submissions/${requestId}`, {}, { status: 401 });
  f.expect('POST', '/auth/refresh', { ...session, accessToken: 'recovered-access' }, { token: null });
  f.expect('GET', `/submissions/${requestId}`, accepted, { token: 'recovered-access' });
  assert.equal(await f.bridge.retryPending(), 'accepted');
  assert.equal(f.bridge.hasPending(), false);
});

test('dispose closes transport and blocks all subsequent network operations', async t => {
  const f = fixture(t);
  await f.pair();
  await f.uncertain();
  f.bridge.dispose();
  assert.equal(f.closes, 1);
  assert.equal(f.bridge.hasPending(), false);
  const count = f.requests.length;
  for (const operation of [() => f.bridge.info(), () => f.bridge.pair('code', 'phone'), () => f.bridge.completePairing('claim'),
    () => f.bridge.conversations(), () => f.bridge.messages('one'), () => f.bridge.cancel('one'), () => f.bridge.send('one', 'text')]) {
    await assert.rejects(operation(), /connection is closed/);
  }
  await assert.rejects(f.bridge.retryPending(), /no pending submission/);
  assert.equal(f.requests.length, count);
});

for (const phase of ['info', 'pairing', 'target', 'submission', 'refresh']) {
  test(`dispose during in-flight ${phase} blocks late completion and follow-up requests`, async t => {
    const f = fixture(t);
    const entered = deferred();
    const wait = deferred();
    let operation;
    if (phase === 'info') {
      f.expect('GET', '/info', identity, { token: null, entered, wait });
      operation = f.bridge.pair('code', 'phone');
    } else if (phase === 'pairing') {
      f.expect('GET', '/info', identity, { token: null });
      f.expect('POST', '/pairings/complete', session, { token: null, entered, wait });
      operation = f.bridge.completePairing('claim');
    } else {
      await f.pair();
      if (phase === 'refresh') {
        f.expect('GET', '/conversations', {}, { status: 401 });
        f.expect('POST', '/auth/refresh', { ...session, accessToken: 'new-access' }, { token: null, entered, wait });
        operation = f.bridge.conversations();
      } else {
        f.expect('GET', targetPath, target, phase === 'target' ? { entered, wait } : {});
        if (phase === 'submission') f.expect('POST', '/submissions', accepted, { entered, wait });
        operation = f.bridge.send(conversationId, 'One message');
      }
    }
    const rejected = assert.rejects(operation, phase === 'refresh' ? /Pair this phone again/ : /connection is closed/);
    await entered.promise;
    f.bridge.dispose();
    assert.equal(f.closes, 1);
    const count = f.requests.length;
    wait.resolve();
    await rejected;
    assert.equal(f.requests.length, count);
    assert.equal(f.bridge.hasPending(), false);
    await assert.rejects(f.bridge.conversations(), /connection is closed/);
    assert.equal(f.requests.length, count);
  });
}
