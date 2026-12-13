import { http } from '@kit.NetworkKit';
import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import { util } from '@kit.ArkTS';
import { common } from '@kit.AbilityKit';
import { SecurePreferences } from '../network/Storage';
import { createCloudAuthClient, FetchJsonResult, RelayAuthInfo, StoredCloudSession, CloudAuthProviderId, DeviceStartInfo, DevicePollResult } from './CloudAuthCore';

export interface CloudAuthProvider { id: CloudAuthProviderId; label: string; }
export interface CloudAuthResult { ok: boolean; error?: string; session?: StoredCloudSession; }
export interface CloudAuthClient {
  authInfo(relay: string): Promise<RelayAuthInfo>;
  providers(issuer: string): Promise<CloudAuthProvider[]>;
  trustedIssuer(relay: string): Promise<string | null>;
  beginSignIn(provider: CloudAuthProviderId, issuer?: string): Promise<string>;
  completeFromUrl(url: string): Promise<CloudAuthResult>;
  accessToken(issuer: string, force?: boolean): Promise<string | undefined>;
  loadSession(): Promise<StoredCloudSession | undefined>;
  signOut(): Promise<void>;
  deviceStart(provider: CloudAuthProviderId, issuer?: string, deviceLabel?: string): Promise<DeviceStartInfo>;
  devicePoll(deviceCode: string): Promise<DevicePollResult>;
  cancelDevice(deviceCode?: string): void;
  cancelSignIn(): Promise<void>;
}

export function cloudAuthFor(preferences: SecurePreferences): CloudAuthClient {
  return createCloudAuthClient({
    fetchJson: async (url, init): Promise<FetchJsonResult> => {
      const request = http.createHttp();
      try {
        const response = await request.request(url, {
          method: init?.method === 'POST' ? http.RequestMethod.POST : http.RequestMethod.GET,
          header: init?.headers, extraData: init?.body,
          expectDataType: http.HttpDataType.STRING, connectTimeout: 15000, readTimeout: 15000,
        });
        const text = typeof response.result === 'string' ? response.result : '';
        let json: Object | null = null;
        try { json = text ? JSON.parse(text) as Object : null; } catch { json = null; }
        return { ok: response.responseCode >= 200 && response.responseCode < 300, status: response.responseCode, json };
      } finally { request.destroy(); }
    },
    digestSha256: async (data) => {
      const md = cryptoFramework.createMd('SHA256');
      md.updateSync({ data });
      return md.digestSync().data;
    },
    randomToken: (bytes) => new util.Base64Helper().encodeToStringSync(cryptoFramework.createRandom().generateRandomSync(bytes).data).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, ''),
    store: {
      get: (key) => preferences.read('cloud-auth:' + key),
      set: (key, value) => preferences.write('cloud-auth:' + key, value),
    },
  });
}

export async function openSystemBrowser(context: common.UIAbilityContext, url: string): Promise<void> {
  await context.startAbility({ action: 'ohos.want.action.viewData', uri: url });
}
