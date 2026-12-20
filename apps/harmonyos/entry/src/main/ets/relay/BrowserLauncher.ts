import { URL } from './NativeRuntime';

/** Only the auth server's device verification page may be handed to a browser. */
export function deviceVerificationUrl(raw: string, issuer: string): string {
  const auth = new URL(issuer);
  const target = new URL(raw);
  const loopback = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(auth.hostname.toLowerCase());
  if ((auth.protocol !== 'https:' && !(auth.protocol === 'http:' && loopback)) ||
      target.origin !== auth.origin || target.username || target.password || target.hash ||
      target.pathname !== '/v1/device/verify') throw new Error('Invalid device verification address.');
  const id = target.searchParams.get('id');
  if (!id || id.length > 128 || target.search !== '?id=' + encodeURIComponent(id)) {
    throw new Error('Invalid device verification parameters.');
  }
  return target.toString();
}
/** Only the auth server's own OAuth start page may be handed to a browser. */
export function authStartUrl(raw: string, issuer: string): string {
  const auth = new URL(issuer);
  const target = new URL(raw);
  const loopback = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(auth.hostname.toLowerCase());
  if ((auth.protocol !== 'https:' && !(auth.protocol === 'http:' && loopback)) ||
      target.origin !== auth.origin || target.username || target.password || target.hash ||
      !/^\/v1\/oauth\/[a-z]+\/start$/.test(target.pathname)) throw new Error('Invalid sign-in address.');
  for (const key of ['code_challenge', 'code_challenge_method', 'client_state', 'redirect_uri', 'client_type']) {
    if (!target.searchParams.get(key)) throw new Error('Invalid sign-in parameters.');
  }
  return target.toString();
}
export interface BrowserWant { action: string; uri: string; bundleName?: string; abilityName?: string; }
/**
 * No verified HarmonyOS Chrome bundle is known, and enumerating other apps needs
 * privileges this app does not hold. Probes therefore stay negative unless a
 * caller supplies a real, verified bundle/ability pair.
 */
export interface ChromeTarget { bundleName: string; abilityName: string; }
export function hasVerifiedChrome(target: ChromeTarget | undefined): boolean {
  return target !== undefined && target.bundleName.length > 0 && target.bundleName.indexOf('android') < 0 && target.abilityName.length > 0;
}
export interface BrowserLaunchContext { startAbility(want: BrowserWant): Promise<void>; }
/** An explicit default-browser choice only. No guessed Chrome bundle or silent fallback. */
export async function openDefaultDeviceBrowser(context: BrowserLaunchContext, raw: string, issuer: string): Promise<void> {
  const uri = deviceVerificationUrl(raw, issuer);
  await context.startAbility({ action: 'ohos.want.action.viewData', uri });
}
/** Opens the OAuth start page in an explicitly chosen browser. The deep link comes back later. */
export async function openAuthStartInBrowser(context: BrowserLaunchContext, raw: string, issuer: string, chrome?: ChromeTarget | undefined): Promise<void> {
  const uri = authStartUrl(raw, issuer);
  if (chrome && hasVerifiedChrome(chrome)) {
    await context.startAbility({ action: 'ohos.want.action.viewData', uri, bundleName: chrome.bundleName, abilityName: chrome.abilityName });
    return;
  }
  await context.startAbility({ action: 'ohos.want.action.viewData', uri });
}
