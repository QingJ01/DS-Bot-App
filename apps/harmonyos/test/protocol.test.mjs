import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { compileFunction } from 'node:vm';

function load(file) {
  const url = new URL(file, import.meta.url);
  let source = readFileSync(url, 'utf8');
  // Strip imports of sibling modules; inject their exports via compile params.
  source = source.replace(/^import \{[^}]+\} from '\.\/Types';\r?\n/gm, '');
  const js = stripTypeScriptTypes(source, { mode: 'strip' }).replace(/^export /gm, '').replace(/^import url from '@ohos.url';\r?\n/gm, '').replace(/new url\.URL/g, 'new URL');
  return js;
}

const protocolSource = load('../entry/src/main/ets/network/Protocol.ts');
const MobileError = compileFunction(protocolSource + '\nreturn MobileError;', [], { filename: 'Protocol.ts' })();
const api = compileFunction(protocolSource + '\nreturn { validateServerUrl, validateTlsPin, requireString, validSession, mergeMessages, applyConversationEvent, errorText };', [], { filename: 'Protocol.ts' })();

const { validateServerUrl, validateTlsPin, requireString, validSession, mergeMessages, applyConversationEvent, errorText } = api;

test('validateServerUrl requires HTTPS except loopback opt-in', () => {
  assert.equal(validateServerUrl('https://bridge.example:8788'), 'https://bridge.example:8788');
  assert.equal(validateServerUrl('https://bridge.example/mobile/v1/'), 'https://bridge.example');
  for (const url of ['http://bridge.example', 'ftp://bridge.example']) {
    assert.throws(() => validateServerUrl(url), (e) => e instanceof Error && e.code === 'insecure_url');
  }
  assert.equal(validateServerUrl('http://127.0.0.1:8788', true), 'http://127.0.0.1:8788');
  assert.throws(() => validateServerUrl('http://bridge.example', true), (e) => e.code === 'insecure_url');
});

test('validateServerUrl rejects credentials, query, hash and custom path', () => {
  for (const url of ['https://user@bridge.example', 'https://bridge.example/?x=1', 'https://bridge.example/#f', 'https://bridge.example/path', 'https://']) {
    assert.throws(() => validateServerUrl(url), (e) => e instanceof Error);
  }
});

test('validateTlsPin enforces sha256 hex form', () => {
  const pin = 'sha256:' + 'a'.repeat(64);
  assert.equal(validateTlsPin(pin), pin);
  for (const bad of ['sha256:ABC', 'sha512:' + 'a'.repeat(64), 'sha256:' + 'g'.repeat(64), 42, undefined]) {
    assert.throws(() => validateTlsPin(bad), (e) => e.code === 'invalid_tls_pin');
  }
});

test('requireString rejects empty values', () => {
  assert.equal(requireString('ok', 'Field'), 'ok');
  for (const bad of ['', '   ', 42, undefined, null]) assert.throws(() => requireString(bad, 'Field'));
});

test('validSession checks expiry and mandatory fields', () => {
  const session = { accessToken: 'a', refreshToken: 'r', deviceId: 'd', serverId: 's', expiresAt: Date.now() + 10000 };
  assert.equal(validSession(session), session);
  for (const field of ['accessToken', 'refreshToken', 'deviceId', 'serverId']) {
    assert.throws(() => validSession({ ...session, [field]: '' }), (e) => e.code === 'invalid_session');
  }
  assert.throws(() => validSession({ ...session, expiresAt: 'not-a-date' }), (e) => e.code === 'invalid_session');
  assert.throws(() => validSession(null), (e) => e.code === 'invalid_session');
});

test('mergeMessages deduplicates by id and prefers newer version', () => {
  const a = { id: '1', sessionId: 's', seq: 1, role: 'user', text: 'old', createdAt: 1 };
  const b = { id: '1', sessionId: 's', seq: 2, role: 'user', text: 'new', createdAt: 2 };
  const c = { id: '2', sessionId: 's', seq: 3, role: 'assistant', text: 'reply', createdAt: 3 };
  assert.deepEqual(mergeMessages([a], [b, c]).map((m) => m.text), ['new', 'reply']);
  assert.deepEqual(mergeMessages([b], [a]).map((m) => m.text), ['new']);
});

test('mergeMessages keeps immutable fields from previous page on stale incoming', () => {
  const previous = { id: '1', sessionId: 's', seq: 5, role: 'assistant', text: 'full', createdAt: 5, author: 'bot' };
  const stale = { id: '1', sessionId: 's', seq: 1, role: 'assistant', text: 'partial', createdAt: 1 };
  const [merged] = mergeMessages([previous], [stale]);
  assert.equal(merged.text, 'full');
  assert.equal(merged.author, 'bot');
});

test('mergeMessages orders pending messages last', () => {
  const pending = { id: 'p', sessionId: 's', seq: 1, role: 'assistant', text: 'stream', createdAt: 1, pending: true };
  const done = { id: 'd', sessionId: 's', seq: 2, role: 'assistant', text: 'done', createdAt: 2 };
  assert.deepEqual(mergeMessages([pending], [done]).map((m) => m.id), ['d', 'p']);
});

test('applyConversationEvent reset drops pending and merges messages', () => {
  const pending = { id: 'p', sessionId: 's', seq: 1, role: 'assistant', text: 'stream', createdAt: 1, pending: true };
  const final = { id: 'f', sessionId: 's', seq: 2, role: 'assistant', text: 'final', createdAt: 2 };
  const result = applyConversationEvent([pending], { type: 'reset', messages: [final] });
  assert.deepEqual(result.map((m) => m.id), ['f']);
});

test('applyConversationEvent delta creates stream message and ignores older index', () => {
  let messages = applyConversationEvent([], { type: 'delta', sessionId: 's', attemptId: 'a', text: 'Hel', index: 0 });
  assert.equal(messages[0].id, 'stream:s:a');
  assert.equal(messages[0].text, 'Hel');
  assert.equal(messages[0].pending, true);
  messages = applyConversationEvent(messages, { type: 'delta', sessionId: 's', attemptId: 'a', text: 'Hello', index: 1 });
  assert.equal(messages[0].text, 'Hello');
  const unchanged = applyConversationEvent(messages, { type: 'delta', sessionId: 's', attemptId: 'a', text: 'OLD', index: 0 });
  assert.equal(unchanged[0].text, 'Hello');
});

test('applyConversationEvent message replaces matching attempt and status clears attempt', () => {
  const stream = { id: 'stream:s:a', sessionId: 's', seq: 1, role: 'assistant', text: 'partial', createdAt: 1, pending: true, attemptId: 'a' };
  const final = { id: 'final', sessionId: 's', seq: 2, role: 'assistant', text: 'complete', createdAt: 2 };
  let messages = applyConversationEvent([stream], { type: 'message', message: final, replaceAttemptId: 'a' });
  assert.deepEqual(messages.map((m) => m.id), ['final']);
  messages = applyConversationEvent([stream], { type: 'status', clearAttempt: true, attemptId: 'a' });
  assert.equal(messages.length, 0);
});

test('errorText returns message for Error and fallback otherwise', () => {
  assert.equal(errorText(new Error('boom')), 'boom');
  assert.equal(errorText('nope'), 'The request could not be completed.');
});

test('MobileError carries code and status', () => {
  const error = new MobileError('x', 'msg', 401);
  assert.equal(error.name, 'MobileError');
  assert.equal(error.code, 'x');
  assert.equal(error.status, 401);
});



