import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { createHash } from 'node:crypto';

const runtime = 'data:text/javascript,' + encodeURIComponent('export const URL=globalThis.URL,btoa=globalThis.btoa,TextEncoder=globalThis.TextEncoder;');
const browserSource = stripTypeScriptTypes(fs.readFileSync(new URL('../entry/src/main/ets/relay/BrowserLauncher.ts', import.meta.url), 'utf8'), { mode: 'transform' }).replace("'./NativeRuntime'", JSON.stringify(runtime));
const browserUri = 'data:text/javascript;base64,' + Buffer.from(browserSource).toString('base64');
const browser = await import(browserUri);
const source = stripTypeScriptTypes(fs.readFileSync(new URL('../entry/src/main/ets/relay/CloudAuthCore.ts', import.meta.url), 'utf8'), { mode: 'transform' }).replace("'./NativeRuntime'", JSON.stringify(runtime)).replace("'./BrowserLauncher'", JSON.stringify(browserUri));
const core = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

function memory() { const values = new Map(); return { get: async key => values.get(key), set: async (key, value) => { if (value === undefined) values.delete(key); else values.set(key, value); }, values }; }
function client(fetchJson, store = memory(), now = () => 1_700_000_000_000, tokens = ['state-token', 'verifier-token']) {
  return core.createCloudAuthClient({ fetchJson, digestSha256: async data => new Uint8Array(createHash('sha256').update(data).digest()), randomToken: () => tokens.shift() || 'extra-token', store, now });
}

test('auth info, providers and the known PKCE S256 vector', async () => {
  assert.equal(await core.pkceChallengeS256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk', async data => new Uint8Array(createHash('sha256').update(data).digest())), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  const seen = [];
  const auth = client(async url => { seen.push(url); return url.endsWith('/v1/auth-info') ? { ok: true, status: 200, json: { authMode: 'required', authIssuer: 'https://auth.dsbot.app' } } : { ok: true, status: 200, json: { providers: [{ id: 'google', label: 'Google' }, { id: 'dropbox', label: 'No' }] } }; });
  assert.deepEqual(await auth.authInfo('wss://relay.dsbot.app/v1/link'), { authMode: 'required', authIssuer: 'https://auth.dsbot.app' });
  assert.deepEqual(await auth.providers('https://auth.dsbot.app'), [{ id: 'google', label: 'Google' }]);
  assert.equal(seen[0], 'https://relay.dsbot.app/v1/auth-info');
});

test('begin, exchange, refresh rotation, expiry and sign-out', async () => {
  const calls = [];
  const store = memory();
  const auth = client(async (url, init) => {
    calls.push([url, init?.body]);
    const body = init?.body ? JSON.parse(init.body) : {};
    if (url.endsWith('/start')) return { ok: true, status: 200, json: {} };
    if (body.grant_type === 'authorization_code') return { ok: true, status: 200, json: { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 30, user: { id: 'user-1', email: 'synthetic@example.test' } } };
    if (body.grant_type === 'refresh_token') return { ok: true, status: 200, json: { access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 900 } };
    return { ok: true, status: 200, json: {} };
  }, store);
  const url = await auth.beginSignIn('github');
  const parsed = new URL(url);
  assert.equal(parsed.origin + parsed.pathname, 'https://auth.dsbot.app/v1/oauth/github/start');
  assert.equal(parsed.searchParams.get('redirect_uri'), 'dsbot://auth/callback');
  assert.equal(parsed.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(parsed.searchParams.get('client_state'), 'state-token');
  const done = await auth.completeFromUrl('dsbot://auth/callback?code=synthetic-code&state=state-token');
  assert.equal(done.ok, true);
  assert.equal(await auth.accessToken('https://auth.dsbot.app', true), 'access-2');
  assert.match(calls.at(-1)[1], /refresh-1/);
  await auth.signOut();
  assert.equal(await auth.loadSession(), undefined);
  assert.match(calls.at(-1)[1], /refresh-2/);
});

test('invalid refresh clears the session and a bad or raced callback cannot replace it', async () => {
  const store = memory();
  let release; const bodies = [];
  const auth = client(async (url, init) => {
    bodies.push(init?.body || '');
    const body = init?.body ? JSON.parse(init.body) : {};
    if (body.grant_type === 'authorization_code' && !release) return await new Promise(resolve => { release = () => resolve({ ok: true, status: 200, json: { access_token: 'old', refresh_token: 'old-refresh', expires_in: 900 } }); });
    if (body.grant_type === 'authorization_code') return { ok: true, status: 200, json: { access_token: 'new', refresh_token: 'new-refresh', expires_in: 900 } };
    return { ok: false, status: 401, json: {} };
  }, store);
  await auth.beginSignIn('google'); const first = auth.completeFromUrl('dsbot://auth/callback?code=one&state=state-token');
  await Promise.resolve(); await auth.beginSignIn('zhihu');
  release(); assert.equal((await first).ok, false);
  assert.equal((await auth.completeFromUrl('dsbot://auth/callback?code=two&state=extra-token')).ok, true);
  assert.equal((await auth.completeFromUrl('dsbot://auth/callback?code=two&state=wrong')).ok, false);
  assert.equal(await auth.accessToken('https://auth.dsbot.app', true), undefined);
  assert.equal(await auth.loadSession(), undefined);
  assert.equal(core.isAccountAuthError({ code: 'ACCOUNT_AUTH_EXPIRED' }), true);
});

test('tokens stay off untrusted relays', () => {
  assert.equal(core.isRelayTrustedForIssuer('wss://relay.dsbot.app/v1/link', 'https://auth.dsbot.app'), true);
  assert.equal(core.isRelayTrustedForIssuer('wss://evil.example/v1/link', 'https://auth.dsbot.app'), false);
  assert.equal(core.isRelayTrustedForIssuer('ws://127.0.0.1:9/v1/link', 'http://localhost:9'), true);
  assert.equal(core.canSendCloudTokenToRelay('ws://relay.example/v1/link'), false);
  assert.equal(core.canSendCloudTokenToRelay('wss://relay.dsbot.app/v1/link'), true);
});

// ---- Device authorization grant (remote/NAS sign-in) ----
const DEVICE_START = { device_code: 'dc-synthetic-1', user_code: 'ABCD-EFGH', verification_uri: 'https://auth.dsbot.app/v1/device/verify?id=dtx_synthetic', expires_in: 600, interval: 3 };
function deviceClient(responses, options = {}) {
  const bodies = [];
  const store = memory();
  let clock = 1_700_000_000_000;
  const auth = core.createCloudAuthClient({
    fetchJson: async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : null;
      bodies.push({ url, body });
      if (url.endsWith('/v1/device/start')) return { ok: true, status: 200, json: { ...DEVICE_START, ...(options.start || {}) } };
      const next = responses.shift();
      if (!next) throw new Error('unexpected poll');
      return next;
    },
    digestSha256: async data => new Uint8Array(createHash('sha256').update(data).digest()),
    randomToken: () => options.verifier || 'synthetic-verifier-0123456789abcdefghij',
    store,
    now: () => clock,
  });
  return { auth, bodies, store, advance: ms => { clock += ms; } };
}
const approved = { ok: true, status: 200, json: { access_token: 'device-access', refresh_token: 'device-refresh', expires_in: 900, user: { id: 'u1', email: 'synthetic@example.test' } } };
const pending = { ok: false, status: 400, json: { error: 'authorization_pending' } };

test('device start sends provider, S256 challenge and label; poll reuses the matching verifier', async () => {
  const f = deviceClient([pending, approved]);
  const start = await f.auth.deviceStart('github', 'https://auth.dsbot.app', 'HarmonyOS app');
  assert.equal(start.userCode, 'ABCD-EFGH');
  assert.equal(start.verificationUri, 'https://auth.dsbot.app/v1/device/verify?id=dtx_synthetic');
  assert.equal(start.interval, 3);
  const startBody = f.bodies[0].body;
  assert.equal(f.bodies[0].url, 'https://auth.dsbot.app/v1/device/start');
  assert.equal(startBody.provider, 'github');
  assert.equal(startBody.code_challenge_method, 'S256');
  assert.equal(startBody.device_label, 'HarmonyOS app');
  assert.match(startBody.code_challenge, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(await f.auth.devicePoll(start.deviceCode).then(r => r.status), 'pending');
  const pollBody = f.bodies[1].body;
  assert.equal(pollBody.grant_type, 'urn:ietf:params:oauth:grant-type:device_code');
  assert.equal(pollBody.device_code, 'dc-synthetic-1');
  assert.equal(await core.pkceChallengeS256(pollBody.code_verifier, async d => new Uint8Array(createHash('sha256').update(d).digest())), startBody.code_challenge);
});

test('pending then approved stores the session and refresh token', async () => {
  const f = deviceClient([pending, approved]);
  const start = await f.auth.deviceStart('google', 'https://auth.dsbot.app');
  assert.equal((await f.auth.devicePoll(start.deviceCode)).status, 'pending');
  const done = await f.auth.devicePoll(start.deviceCode);
  assert.equal(done.status, 'approved');
  const saved = await f.auth.loadSession();
  assert.equal(saved.refreshToken, 'device-refresh');
  assert.equal(saved.issuer, 'https://auth.dsbot.app');
});

test('access_denied and expired_token are distinct terminal results', async () => {
  const denied = deviceClient([{ ok: false, status: 400, json: { error: 'access_denied' } }]);
  const d = await denied.auth.deviceStart('zhihu', 'https://auth.dsbot.app');
  assert.equal((await denied.auth.devicePoll(d.deviceCode)).status, 'denied');
  assert.equal((await denied.auth.devicePoll(d.deviceCode)).status, 'error');
  const expired = deviceClient([{ ok: false, status: 400, json: { error: 'expired_token' } }]);
  const e = await expired.auth.deviceStart('zhihu', 'https://auth.dsbot.app');
  assert.equal((await expired.auth.devicePoll(e.deviceCode)).status, 'expired');
});

test('slow_down stretches the poll interval and unknown errors map to error', async () => {
  const f = deviceClient([{ ok: false, status: 400, json: { error: 'slow_down' } }, { ok: false, status: 400, json: { error: 'invalid_grant' } }]);
  const start = await f.auth.deviceStart('github', 'https://auth.dsbot.app');
  const slow = await f.auth.devicePoll(start.deviceCode);
  assert.equal(slow.status, 'pending');
  assert.equal(slow.interval, 5);
  const bad = await f.auth.devicePoll(start.deviceCode);
  assert.equal(bad.status, 'error');
  assert.equal(bad.error, 'invalid_grant');
});

test('cancel stops polling and the local TTL expires without another request', async () => {
  const cancelled = deviceClient([]);
  const c = await cancelled.auth.deviceStart('github', 'https://auth.dsbot.app');
  cancelled.auth.cancelDevice(c.deviceCode);
  assert.equal((await cancelled.auth.devicePoll(c.deviceCode)).error, 'cancelled');
  const ttl = deviceClient([]);
  const t = await ttl.auth.deviceStart('github', 'https://auth.dsbot.app');
  ttl.advance(10 * 60_000 + 1);
  assert.equal((await ttl.auth.devicePoll(t.deviceCode)).status, 'expired');
  assert.equal(ttl.bodies.length, 1);
});

test('device browser launcher validates destination before dispatch and never guesses a Chrome bundle', async () => {
  const calls=[];
  const context={startAbility:async want=>{calls.push(want);}};
  const good='https://auth.dsbot.app/v1/device/verify?id=dtx_fixture';
  await browser.openDefaultDeviceBrowser(context,good,'https://auth.dsbot.app');
  assert.deepEqual(calls,[{action:'ohos.want.action.viewData',uri:good}]);
  for(const bad of ['https://evil.example/v1/device/verify?id=x','http://auth.dsbot.app/v1/device/verify?id=x','dsbot://auth/callback?code=x','https://user:pass@auth.dsbot.app/v1/device/verify?id=x','https://auth.dsbot.app/v1/device/verify?id=x&access_token=synthetic','https://auth.dsbot.app/v1/device/verify?id=x#fragment','https://auth.dsbot.app/v1/device/verify?id=x&device_code=synthetic']){
    await assert.rejects(browser.openDefaultDeviceBrowser(context,bad,'https://auth.dsbot.app'));
  }
  assert.equal(calls.length,1);
  let failures=0;
  await assert.rejects(browser.openDefaultDeviceBrowser({startAbility:async()=>{failures++;throw new Error('browser unavailable');}},good,'https://auth.dsbot.app'));
  assert.equal(failures,1);
});

test('device start rejects malicious verification links before creating a pollable flow', async () => {
  for(const verification_uri of ['https://evil.example/v1/device/verify?id=x','https://auth.dsbot.app/v1/device/verify?id=x&refresh_token=synthetic']) {
    const f=deviceClient([],{start:{verification_uri}});
    await assert.rejects(f.auth.deviceStart('google','https://auth.dsbot.app'));
    assert.equal((await f.auth.devicePoll('dc-synthetic-1')).error,'cancelled');
  }
});

test('Harmony primary sign-in uses the mobile deep link and keeps device code only as fallback', () => {
  const ui=fs.readFileSync(new URL('../entry/src/main/ets/pages/RelayIndex.ets',import.meta.url),'utf8');
  const begin=ui.slice(ui.indexOf('private async beginAccount('),ui.indexOf('private async startDeviceAccount('));
  assert.match(begin,/this\.auth\.beginSignIn\(provider/);
  assert.match(begin,/openAuthStartInBrowser\(/);
  assert.doesNotMatch(begin,/deviceStart\(/);
  assert.match(ui,/改用设备码登录/);
  assert.match(ui,/未找到鸿蒙版Chrome，将用默认浏览器/);
  assert.match(ui,/App 会自动检测/);
  assert.match(ui,/Text\(this\.authStartUri\).*copyOption/);
  assert.doesNotMatch(ui,/com\.android\.chrome/);
});
test('auth start URL validation enforces issuer origin, oauth path and required PKCE parameters', () => {
  const issuer='https://auth.dsbot.app';
  const good=issuer+'/v1/oauth/google/start?client_type=mobile&redirect_uri=dsbot%3A%2F%2Fauth%2Fcallback&code_challenge=abc&code_challenge_method=S256&client_state=xyz';
  assert.equal(browser.authStartUrl(good,issuer),good);
  for(const bad of [
    'https://evil.example/v1/oauth/google/start?client_type=mobile&redirect_uri=dsbot%3A%2F%2Fauth%2Fcallback&code_challenge=a&code_challenge_method=S256&client_state=x',
    issuer+'/v1/oauth/google/start?client_type=mobile&code_challenge=a&code_challenge_method=S256&client_state=x',
    issuer+'/v1/device/verify?id=x',
    issuer+'/v1/oauth/google/start?client_type=mobile&redirect_uri=dsbot%3A%2F%2Fauth%2Fcallback&code_challenge=a&code_challenge_method=S256&client_state=x#frag'
  ]) assert.throws(()=>browser.authStartUrl(bad,issuer));
});
test('beginSignIn sends the exact mobile redirect and S256 parameters', async () => {
  const store=memory();
  const auth=client(async()=>({ok:true,status:200,json:{}}),store);
  const url=await auth.beginSignIn('github','https://auth.dsbot.app');
  const parsed=new URL(url);
  assert.equal(parsed.origin+parsed.pathname,'https://auth.dsbot.app/v1/oauth/github/start');
  assert.equal(parsed.searchParams.get('client_type'),'mobile');
  assert.equal(parsed.searchParams.get('redirect_uri'),'dsbot://auth/callback');
  assert.equal(parsed.searchParams.get('code_challenge_method'),'S256');
  assert.match(parsed.searchParams.get('code_challenge'),/^[A-Za-z0-9_-]{43}$/);
  assert.equal(parsed.searchParams.get('client_state'),'state-token');
  const pending=JSON.parse(await store.get('dsbot.cloudAuthPending'));
  assert.equal(pending.redirectUri,'dsbot://auth/callback');
  assert.equal(pending.state,'state-token');
});
const inboxSource=stripTypeScriptTypes(fs.readFileSync(new URL('../entry/src/main/ets/relay/AuthCallbackInbox.ts',import.meta.url),'utf8'),{mode:'transform'});
const {AuthCallbackInbox}=await import('data:text/javascript;base64,'+Buffer.from(inboxSource).toString('base64'));
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('cold callback is buffered until auth initialization, hot duplicate is processed only once',async()=>{
 const inbox=new AuthCallbackInbox(),calls=[];
 const callback='dsbot://auth/callback?code=synthetic&state=one';
 assert.equal(inbox.capture(callback),true);await flush();assert.equal(calls.length,0);
 let release;const gate=new Promise(resolve=>release=resolve);
 const detach=inbox.attach(async uri=>{calls.push(uri);await gate;return true;});
 inbox.capture(callback);release();await flush();inbox.capture(callback);await flush();assert.equal(calls.length,1);
 inbox.capture('dsbot://auth/callback?code=synthetic-next&state=two');await flush();assert.equal(calls.length,2);
 detach();assert.equal(inbox.capture('dsbot://pair?code=ignored'),false);
 assert.equal(inbox.capture('dsbot://auth/callback-evil?code=ignored'),false);
});
test('cold core resumes persisted verifier and repeated callback never exchanges its code twice',async()=>{
 const store=memory();let count=0;
 const start=client(async()=>{throw Error('not called');},store);
 await start.beginSignIn('google');
 const resumed=client(async()=>{count++;return {ok:true,status:200,json:{access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_in:900}};},store);
 const callback='dsbot://auth/callback?code=synthetic&state=state-token';
 const answers=await Promise.all([resumed.completeFromUrl(callback),resumed.completeFromUrl(callback)]);
 assert.equal(answers.every(answer=>answer.ok),true);assert.equal(count,1);
 assert.equal((await resumed.completeFromUrl(callback)).ok,true);assert.equal(count,1);
});
test('wrong state, expired callback and cancellation never exchange or persist a stale account',async()=>{
 const store=memory();let time=1700000000000,calls=0,release;
 const auth=client(async()=>{calls++;return new Promise(resolve=>{release=()=>resolve({ok:true,status:200,json:{access_token:'synthetic',refresh_token:'synthetic-refresh'}});});},store,()=>time);
 await auth.beginSignIn('google');assert.equal((await auth.completeFromUrl('dsbot://auth/callback?code=synthetic&state=wrong')).ok,false);assert.equal(calls,0);
 time+=600001;assert.match((await auth.completeFromUrl('dsbot://auth/callback?code=synthetic&state=state-token')).error,/expired/);assert.equal(calls,0);
 await auth.beginSignIn('github');const pending=auth.completeFromUrl('dsbot://auth/callback?code=synthetic&state=extra-token');await flush();assert.equal(calls,1);
 await auth.cancelSignIn();release();assert.equal((await pending).ok,false);assert.equal(await auth.loadSession(),undefined);
});
test('exported singleton callback skill and cold-ready subscription use exact auth route',()=>{
 const module=JSON.parse(fs.readFileSync(new URL('../entry/src/main/module.json5',import.meta.url),'utf8'));
 const ability=module.module.abilities.find(a=>a.name==='EntryAbility');assert.equal(ability.exported,true);assert.equal(ability.launchType,'singleton');
 const skill=ability.skills.find(s=>s.uris?.some(u=>u.scheme==='dsbot'&&u.host==='auth'));
 assert.ok(skill.actions.includes('ohos.want.action.viewData'));assert.ok(skill.entities.includes('entity.system.browsable'));
 assert.equal(skill.uris[0].pathStartWith,'/callback');
 const entry=fs.readFileSync(new URL('../entry/src/main/ets/entryability/EntryAbility.ets',import.meta.url),'utf8');
 assert.match(entry,/onCreate\(want: Want\).*captureAuth/);assert.match(entry,/onNewWant\(want: Want\).*captureAuth/);assert.match(entry,/authCallbackInbox.capture\(uri\)/);
 const ui=fs.readFileSync(new URL('../entry/src/main/ets/pages/RelayIndex.ets',import.meta.url),'utf8');
 assert.ok(ui.indexOf('await this.model.init();')<ui.indexOf('authCallbackInbox.attach('));
 assert.doesNotMatch(ui,/@Watch\('authCallbackChanged'\)/);
});

