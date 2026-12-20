import { URL, btoa, TextEncoder } from './NativeRuntime';
import { deviceVerificationUrl } from './BrowserLauncher';

export const DEFAULT_CLOUD_AUTH_ISSUER = 'https://auth.dsbot.app';
export const MOBILE_AUTH_REDIRECT_URI = 'dsbot://auth/callback';
export const CLOUD_AUTH_PROVIDERS = ['google', 'github', 'zhihu'] as const;
export type CloudAuthProviderId = 'google' | 'github' | 'zhihu';
export interface CloudAuthUser { id: string; displayName?: string | null; email?: string | null; providers?: string[]; }
export interface StoredCloudSession { issuer: string; refreshToken: string; user: CloudAuthUser | null; updatedAt: number; }
export interface RelayAuthInfo { authMode: 'off' | 'optional' | 'required'; authIssuer?: string; }
export interface FetchJsonResult { ok: boolean; status: number; json: Object | null; }
export const DEVICE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:device_code';
export interface DeviceStartInfo { deviceCode: string; userCode: string; verificationUri: string; expiresIn: number; interval: number; }
export interface CallbackResult { ok: boolean; session?: StoredCloudSession; error?: string; }
export interface DevicePollResult { status: 'pending' | 'approved' | 'denied' | 'expired' | 'error'; session?: StoredCloudSession; error?: string; interval?: number; }
interface DeviceFlow { issuer: string; verifier: string; deviceLabel: string; createdAt: number; expiresAt: number; interval: number; cancelled: boolean; }
export interface FetchJsonInit { method?: string; headers?: Record<string, string>; body?: string; }
export type FetchJson = (url: string, init?: FetchJsonInit) => Promise<FetchJsonResult>;
export interface CloudAuthStore { get(key: string): Promise<string | undefined>; set(key: string, value: string | undefined): Promise<void>; }
const SESSION_KEY = 'dsbot.cloudAuth';
const PENDING_KEY = 'dsbot.cloudAuthPending';
const TOKEN_MARGIN_MS = 60_000;
const PENDING_TTL_MS = 10 * 60_000;

export function isLoopbackHostname(hostname: string): boolean {
  const bare = hostname.toLowerCase();
  return bare === '127.0.0.1' || bare === 'localhost' || bare === '[::1]' || bare === '::1';
}
export function normalizeCloudAuthIssuer(raw: string | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.username || parsed.password || parsed.hash) return null;
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname))) return null;
    return parsed.origin;
  } catch { return null; }
}
export function canSendCloudTokenToRelay(relayWsUrl: string): boolean {
  try {
    const parsed = new URL(relayWsUrl);
    if (parsed.username || parsed.password) return false;
    if (parsed.protocol === 'wss:') return parsed.host.length > 0;
    return parsed.protocol === 'ws:' && isLoopbackHostname(parsed.hostname);
  } catch { return false; }
}
export function isOfficialRelayUrl(relayWsUrl: string): boolean {
  try {
    const parsed = new URL(relayWsUrl);
    return parsed.protocol === 'wss:' && !parsed.username && !parsed.password && parsed.hostname.toLowerCase() === 'relay.dsbot.app' && (parsed.port === '' || parsed.port === '443') && (parsed.pathname === '/v1/link' || parsed.pathname === '/v1/link/');
  } catch { return false; }
}
export function relayAuthInfoUrl(relayWsUrl: string): string | null {
  if (!canSendCloudTokenToRelay(relayWsUrl)) return null;
  const parsed = new URL(relayWsUrl);
  parsed.protocol = parsed.protocol === 'wss:' ? 'https:' : 'http:';
  parsed.pathname = parsed.pathname.replace(/\/v1\/link\/?$/, '') + '/v1/auth-info';
  parsed.search = ''; parsed.hash = '';
  return parsed.toString();
}
function relayOrigin(relayWsUrl: string): string | null {
  if (!canSendCloudTokenToRelay(relayWsUrl)) return null;
  const parsed = new URL(relayWsUrl);
  parsed.protocol = parsed.protocol === 'wss:' ? 'https:' : 'http:';
  return parsed.origin;
}
export function isRelayTrustedForIssuer(relayWsUrl: string, authIssuer: string | undefined, trustedRelayOrigins: string[] = []): boolean {
  const issuer = normalizeCloudAuthIssuer(authIssuer);
  const origin = relayOrigin(relayWsUrl);
  if (!issuer || !origin) return false;
  if (issuer === DEFAULT_CLOUD_AUTH_ISSUER) { if (isOfficialRelayUrl(relayWsUrl)) return true; }
  else {
    const relay = new URL(origin); const auth = new URL(issuer);
    if ((isLoopbackHostname(relay.hostname) && isLoopbackHostname(auth.hostname)) || origin === issuer) return true;
  }
  return trustedRelayOrigins.some(entry => normalizeCloudAuthIssuer(entry) === origin);
}
function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
export async function pkceChallengeS256(verifier: string, digestSha256: (data: Uint8Array) => Promise<Uint8Array>): Promise<string> {
  return base64Url(await digestSha256(new TextEncoder().encode(verifier)));
}
export function parseMobileAuthCallbackUrl(rawUrl: string): { code?: string; error?: string; state: string } | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.username || parsed.password || parsed.protocol.toLowerCase() !== 'dsbot:' || parsed.host.toLowerCase() !== 'auth') return null;
    if (parsed.pathname !== '/callback' && parsed.pathname !== '/callback/') return null;
    const state = parsed.searchParams.get('state');
    const code = parsed.searchParams.get('code') ?? undefined;
    const error = parsed.searchParams.get('error') ?? undefined;
    return state && (code || error) ? { code, error, state } : null;
  } catch { return null; }
}
export function isAccountAuthError(error: Object): boolean {
  const code = (error as { code?: string }).code;
  return code === 'ACCOUNT_AUTH_REQUIRED' || code === 'ACCOUNT_AUTH_EXPIRED' || code === 'ACCOUNT_AUTH_INVALID';
}
interface PendingFlow { provider: CloudAuthProviderId; issuer: string; state: string; codeVerifier: string; redirectUri: string; authUrl: string; createdAt: number; }
interface TokenJson { access_token?: string; refresh_token?: string; expires_in?: number; user?: CloudAuthUser; }

export function createCloudAuthClient(deps: { fetchJson: FetchJson; digestSha256: (data: Uint8Array) => Promise<Uint8Array>; randomToken: (bytes: number) => string; store: CloudAuthStore; now?: () => number; }) {
  const now = deps.now ?? (() => Date.now());
  let generation = 0;
  let cached: { issuer: string; token: string; expiresAt: number } | undefined;
  let refreshFlight: Promise<string | undefined> | undefined;
  const deviceFlows = new Map<string, DeviceFlow>();
  const callbackFlights = new Map<string, Promise<CallbackResult>>();
  const callbackSuccesses = new Map<string, CallbackResult>();
  let storageTail: Promise<void> = Promise.resolve();
  const serialWrite = (operation: () => Promise<void>): Promise<void> => {
    const result = storageTail.then(operation);
    storageTail = result.catch(() => {});
    return result;
  };
  const readSession = async (): Promise<StoredCloudSession | undefined> => {
    const raw = await deps.store.get(SESSION_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as StoredCloudSession;
    const issuer = normalizeCloudAuthIssuer(parsed.issuer);
    return issuer && parsed.refreshToken ? { issuer, refreshToken: parsed.refreshToken, user: parsed.user ?? null, updatedAt: parsed.updatedAt } : undefined;
  };
  const authInfo = async (relay: string): Promise<RelayAuthInfo> => {
    const url = relayAuthInfoUrl(relay);
    if (!url) return { authMode: 'off' };
    const res = await deps.fetchJson(url, { headers: { accept: 'application/json' } });
    const json = res.json as RelayAuthInfo | null;
    if (!res.ok || !json) return { authMode: 'off' };
    const issuer = normalizeCloudAuthIssuer(json.authIssuer);
    const mode: 'off' | 'optional' | 'required' = json.authMode === 'required' || json.authMode === 'optional' ? json.authMode : 'off';
    return issuer ? { authMode: mode, authIssuer: issuer } : { authMode: mode };
  };
  const trustedRelays = async (issuer: string): Promise<string[]> => {
    const res = await deps.fetchJson(issuer + '/v1/providers', { headers: { accept: 'application/json' } });
    const values = (res.json as { trustedRelays?: string[] } | null)?.trustedRelays ?? [];
    const out: string[] = [];
    if (res.ok) values.forEach(entry => { const normalized = normalizeCloudAuthIssuer(entry); if (normalized) out.push(normalized); });
    return out;
  };
  return {
    generation: () => generation,
    loadSession: readSession,
    authInfo,
    providers: async (issuer: string) => {
      const res = await deps.fetchJson(issuer + '/v1/providers', { headers: { accept: 'application/json' } });
      const values = (res.json as { providers?: { id?: string; label?: string }[] } | null)?.providers ?? [];
      return values.filter(item => item.id === 'google' || item.id === 'github' || item.id === 'zhihu').map(item => ({ id: item.id as CloudAuthProviderId, label: item.label || item.id }));
    },
    trustedIssuer: async (relay: string): Promise<string | null> => {
      const info = await authInfo(relay);
      if ((info.authMode !== 'optional' && info.authMode !== 'required') || !info.authIssuer) return null;
      if (isRelayTrustedForIssuer(relay, info.authIssuer)) return info.authIssuer;
      return isRelayTrustedForIssuer(relay, info.authIssuer, await trustedRelays(info.authIssuer)) ? info.authIssuer : null;
    },
    beginSignIn: async (provider: CloudAuthProviderId, rawIssuer?: string): Promise<string> => {
      const issuer = normalizeCloudAuthIssuer(rawIssuer || DEFAULT_CLOUD_AUTH_ISSUER);
      if (!issuer || !CLOUD_AUTH_PROVIDERS.includes(provider)) throw new Error('Auth provider or issuer is invalid.');
      const myGeneration = ++generation;
      callbackSuccesses.clear();
      const state = deps.randomToken(24); const verifier = deps.randomToken(48);
      const challenge = await pkceChallengeS256(verifier, deps.digestSha256);
      const url = new URL(issuer + '/v1/oauth/' + provider + '/start');
      url.searchParams.set('client_type', 'mobile'); url.searchParams.set('redirect_uri', MOBILE_AUTH_REDIRECT_URI);
      url.searchParams.set('code_challenge', challenge); url.searchParams.set('code_challenge_method', 'S256'); url.searchParams.set('client_state', state);
      if (generation === myGeneration) await deps.store.set(PENDING_KEY, JSON.stringify({ provider, issuer, state, codeVerifier: verifier, redirectUri: MOBILE_AUTH_REDIRECT_URI, authUrl: url.toString(), createdAt: now() } as PendingFlow));
      return url.toString();
    },
    completeFromUrl: async (rawUrl: string): Promise<CallbackResult> => {
      const success = callbackSuccesses.get(rawUrl);
      if (success) return success;
      const existing = callbackFlights.get(rawUrl);
      if (existing) return existing;
      const myGeneration = generation;
      const work = (async (): Promise<CallbackResult> => {
        const callback = parseMobileAuthCallbackUrl(rawUrl);
        const raw = await deps.store.get(PENDING_KEY);
        if (generation !== myGeneration) return { ok: false, error: 'Sign-in was cancelled.' };
        const pending = raw ? JSON.parse(raw) as PendingFlow : undefined;
        if (!callback || !pending || pending.state !== callback.state) return { ok: false, error: 'Sign-in could not be verified.' };
        if (now() - pending.createdAt > PENDING_TTL_MS || now() < pending.createdAt) return { ok: false, error: 'Sign-in expired.' };
        if (callback.error) return { ok: false, error: callback.error === 'access_denied' ? 'Sign-in was cancelled.' : 'Sign-in failed.' };
        const issuer = normalizeCloudAuthIssuer(pending.issuer);
        if (!issuer || pending.redirectUri !== MOBILE_AUTH_REDIRECT_URI) return { ok: false, error: 'Sign-in could not be verified.' };
        const res = await deps.fetchJson(issuer + '/v1/token', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ grant_type: 'authorization_code', code: callback.code, redirect_uri: pending.redirectUri, code_verifier: pending.codeVerifier, device_label: 'HarmonyOS app' }) });
        const json = res.json as TokenJson | null;
        if (generation !== myGeneration) return { ok: false, error: 'Sign-in was cancelled.' };
        if (!res.ok || !json?.access_token || !json.refresh_token) return { ok: false, error: 'Could not finish signing in.' };
        const session: StoredCloudSession = { issuer, refreshToken: json.refresh_token, user: json.user ?? null, updatedAt: now() };
        let saved = false;
        await serialWrite(async () => {
          if (generation !== myGeneration) return;
          await deps.store.set(SESSION_KEY, JSON.stringify(session));
          if (generation !== myGeneration) return;
          await deps.store.set(PENDING_KEY, undefined);
          if (generation !== myGeneration) return;
          generation++;
          cached = { issuer, token: json.access_token!, expiresAt: now() + (json.expires_in ?? 900) * 1000 };
          saved = true;
        });
        if (!saved) return { ok: false, error: 'Sign-in was cancelled.' };
        const result: CallbackResult = { ok: true, session };
        callbackSuccesses.set(rawUrl, result);
        return result;
      })();
      callbackFlights.set(rawUrl, work);
      try { return await work; } finally { callbackFlights.delete(rawUrl); }
    },
    cancelSignIn: async (): Promise<void> => {
      generation++; callbackSuccesses.clear();
      await serialWrite(async () => { await deps.store.set(PENDING_KEY, undefined); });
    },
    deviceStart: async (provider: CloudAuthProviderId, rawIssuer?: string, deviceLabel = 'HarmonyOS app'): Promise<DeviceStartInfo> => {
      const issuer = normalizeCloudAuthIssuer(rawIssuer || DEFAULT_CLOUD_AUTH_ISSUER);
      if (!issuer || !CLOUD_AUTH_PROVIDERS.includes(provider)) throw new Error('Auth provider or issuer is invalid.');
      const verifier = deps.randomToken(48);
      const challenge = await pkceChallengeS256(verifier, deps.digestSha256);
      const res = await deps.fetchJson(issuer + '/v1/device/start', {
        method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ provider, code_challenge: challenge, code_challenge_method: 'S256', device_label: deviceLabel }),
      });
      const json = res.json as Record<string, Object> | null;
      const deviceCode = json ? json.device_code : undefined;
      const userCode = json ? json.user_code : undefined;
      const verificationUri = json ? json.verification_uri : undefined;
      if (!res.ok || typeof deviceCode !== 'string' || typeof userCode !== 'string' || typeof verificationUri !== 'string') {
        throw new Error('Could not start device sign-in.');
      }
      const safeVerificationUri = deviceVerificationUrl(verificationUri, issuer);
      const expiresIn = typeof json!.expires_in === 'number' ? json!.expires_in as number : 600;
      const interval = typeof json!.interval === 'number' ? json!.interval as number : 3;
      deviceFlows.set(deviceCode, { issuer, verifier, deviceLabel, createdAt: now(), expiresAt: now() + expiresIn * 1000, interval, cancelled: false });
      return { deviceCode, userCode, verificationUri: safeVerificationUri, expiresIn, interval };
    },
    devicePoll: async (deviceCode: string): Promise<DevicePollResult> => {
      const flow = deviceFlows.get(deviceCode);
      if (!flow || flow.cancelled) return { status: 'error', error: 'cancelled' };
      if (now() > flow.expiresAt) { deviceFlows.delete(deviceCode); return { status: 'expired', error: 'expired_token' }; }
      const res = await deps.fetchJson(flow.issuer + '/v1/token', {
        method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ grant_type: DEVICE_GRANT_TYPE, device_code: deviceCode, code_verifier: flow.verifier, device_label: flow.deviceLabel }),
      });
      const json = res.json as Record<string, Object> | null;
      const errorCode = json && typeof json.error === 'string' ? json.error as string : '';
      if (res.ok) {
        const tokenJson = json as TokenJson | null;
        if (!tokenJson || typeof tokenJson.access_token !== 'string' || typeof tokenJson.refresh_token !== 'string') {
          return { status: 'error', error: 'invalid_response' };
        }
        const session: StoredCloudSession = { issuer: flow.issuer, refreshToken: tokenJson.refresh_token, user: tokenJson.user ?? null, updatedAt: now() };
        generation++;
        cached = { issuer: session.issuer, token: tokenJson.access_token, expiresAt: now() + (tokenJson.expires_in ?? 900) * 1000 };
        await deps.store.set(SESSION_KEY, JSON.stringify(session));
        deviceFlows.delete(deviceCode);
        return { status: 'approved', session };
      }
      if (errorCode === 'authorization_pending') return { status: 'pending', interval: flow.interval };
      if (errorCode === 'slow_down') { flow.interval = flow.interval + 2; return { status: 'pending', interval: flow.interval }; }
      if (errorCode === 'access_denied') { deviceFlows.delete(deviceCode); return { status: 'denied', error: 'access_denied' }; }
      if (errorCode === 'expired_token') { deviceFlows.delete(deviceCode); return { status: 'expired', error: 'expired_token' }; }
      return { status: 'error', error: errorCode || 'device_auth_failed' };
    },
    cancelDevice: (deviceCode?: string): void => {
      if (deviceCode) { const flow = deviceFlows.get(deviceCode); if (flow) flow.cancelled = true; deviceFlows.delete(deviceCode); return; }
      deviceFlows.forEach(flow => { flow.cancelled = true; });
      deviceFlows.clear();
    },
    accessToken: async (issuer: string, force = false): Promise<string | undefined> => {
      const myGeneration = generation;
      const session = await readSession();
      if (!session || session.issuer !== issuer) return undefined;
      if (!force && cached && cached.issuer === issuer && now() + TOKEN_MARGIN_MS < cached.expiresAt) return cached.token;
      if (!refreshFlight) refreshFlight = (async () => {
        const res = await deps.fetchJson(session.issuer + '/v1/token', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: session.refreshToken }) });
        if (myGeneration !== generation) return undefined;
        if (res.status === 400 || res.status === 401) { generation++; cached = undefined; await deps.store.set(SESSION_KEY, undefined); return undefined; }
        const json = res.json as TokenJson | null;
        if (!res.ok || !json?.access_token || !json.refresh_token) return undefined;
        cached = { issuer, token: json.access_token, expiresAt: now() + (json.expires_in ?? 900) * 1000 };
        await deps.store.set(SESSION_KEY, JSON.stringify({ issuer, refreshToken: json.refresh_token, user: json.user ?? session.user, updatedAt: now() }));
        return json.access_token;
      })().finally(() => { refreshFlight = undefined; });
      return refreshFlight;
    },
    signOut: async () => {
      generation++; callbackSuccesses.clear(); const session = await readSession(); cached = undefined; await serialWrite(async () => { await deps.store.set(SESSION_KEY, undefined); await deps.store.set(PENDING_KEY, undefined); });
      if (session) await deps.fetchJson(session.issuer + '/v1/logout', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ refresh_token: session.refreshToken }) }).catch(() => undefined);
    },
  };
}
