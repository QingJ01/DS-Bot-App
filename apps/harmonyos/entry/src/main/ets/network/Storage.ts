import { preferences } from '@kit.ArkData';
import { common } from '@kit.AbilityKit';
import { ensureStorageKey, storageFailure } from './KeyLifecycle';
import { BusinessError } from '@kit.BasicServicesKit';
import { util } from '@kit.ArkTS';
import { huks } from '@kit.UniversalKeystoreKit';
import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import { TokenStoreMemory, CacheMemory } from './MobileClient';
import { SubmissionJournal, PendingSubmission } from './SubmissionQueue';

const KEY_ALIAS = 'dsbot.mobile.credentials.v1';
const b64 = new util.Base64Helper();
let keyInitialization: Promise<void> | undefined;

/** Encrypt authenticated session and write-ahead send records with a non-exportable HUKS key. */
export class SecurePreferences {
  private pref: preferences.Preferences | undefined;
  async init(context: common.Context): Promise<void> {
    this.pref = await preferences.getPreferences(context, { name: 'dsbot_secure_v1' });
    const pref = this.pref;
    if (!keyInitialization) {
      keyInitialization = ensureStorageKey({
        exists: () => huks.isKeyItemExist(KEY_ALIAS, { properties: [] }),
        hasEncryptedState: async () => {
          const records = await pref.getAll();
          return Object.values(records).some(value => typeof value === 'string' && value.startsWith('v1.'));
        },
        create: () => huks.generateKeyItem(KEY_ALIAS, { properties: [
          { tag: huks.HuksTag.HUKS_TAG_ALGORITHM, value: huks.HuksKeyAlg.HUKS_ALG_AES },
          { tag: huks.HuksTag.HUKS_TAG_KEY_SIZE, value: 256 },
          { tag: huks.HuksTag.HUKS_TAG_PURPOSE, value: huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_ENCRYPT | huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_DECRYPT },
          { tag: huks.HuksTag.HUKS_TAG_BLOCK_MODE, value: huks.HuksCipherMode.HUKS_MODE_GCM },
          { tag: huks.HuksTag.HUKS_TAG_PADDING, value: huks.HuksKeyPadding.HUKS_PADDING_NONE }
        ] })
      }).catch(error => { keyInitialization = undefined; throw error; });
    }
    await keyInitialization;
    // Validate the device keystore API in memory; compilation alone cannot verify GCM tag semantics.
    const nonce = cryptoFramework.createRandom().generateRandomSync(12).data;
    const probe = new util.TextEncoder().encodeInto('dsbot-secure-store-check');
    const sealed = await this.crypt(probe, nonce, true);
    const opened = await this.crypt(sealed, nonce, false);
    if (opened.length !== probe.length || opened.some((value, index) => value !== probe[index])) {
      throw new Error('The native secure store self-test failed.');
    }
  }
  private async crypt(input: Uint8Array, nonce: Uint8Array, encrypt: boolean): Promise<Uint8Array> {
    const properties: huks.HuksParam[] = [
      { tag: huks.HuksTag.HUKS_TAG_ALGORITHM, value: huks.HuksKeyAlg.HUKS_ALG_AES },
      { tag: huks.HuksTag.HUKS_TAG_PURPOSE, value: encrypt ? huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_ENCRYPT : huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_DECRYPT },
      { tag: huks.HuksTag.HUKS_TAG_BLOCK_MODE, value: huks.HuksCipherMode.HUKS_MODE_GCM },
      { tag: huks.HuksTag.HUKS_TAG_PADDING, value: huks.HuksKeyPadding.HUKS_PADDING_NONE },
      { tag: huks.HuksTag.HUKS_TAG_NONCE, value: nonce },
      { tag: huks.HuksTag.HUKS_TAG_ASSOCIATED_DATA, value: new util.TextEncoder().encodeInto('dsbot-mobile-v1') }
    ];
    let payload = input;
    if (!encrypt) {
      if (input.length < 16) throw new Error('Encrypted state is incomplete.');
      properties.push({ tag: huks.HuksTag.HUKS_TAG_AE_TAG, value: input.slice(input.length - 16) });
      payload = input.slice(0, input.length - 16);
    }
    const session = await huks.initSession(KEY_ALIAS, { properties });
    const result = await huks.finishSession(session.handle, { properties, inData: payload });
    if (!result.outData) throw new Error('The secure store did not return encrypted data.');
    return result.outData;
  }
  async read(key: string): Promise<string | undefined> {
    if (!this.pref) throw new Error('Secure storage is not initialized.');
    const raw = await this.pref.get(key, '');
    if (typeof raw !== 'string' || !raw) return undefined;
    const pieces = raw.split('.');
    if (pieces.length !== 3 || pieces[0] !== 'v1') throw new Error('Unsupported encrypted state.');
    try {
      const plain = await this.crypt(b64.decodeSync(pieces[2]), b64.decodeSync(pieces[1]), false);
      return new util.TextDecoder().decodeToString(plain);
    } catch (error) { throw storageFailure('读取加密数据', error); }
  }
  async write(key: string, text: string | undefined): Promise<void> {
    if (!this.pref) throw new Error('Secure storage is not initialized.');
    if (text === undefined) await this.pref.delete(key);
    else {
      const nonce = cryptoFramework.createRandom().generateRandomSync(12).data;
      const cipher = await this.crypt(new util.TextEncoder().encodeInto(text), nonce, true);
      await this.pref.put(key, 'v1.' + b64.encodeToStringSync(nonce) + '.' + b64.encodeToStringSync(cipher));
    }
    await this.pref.flush();
  }
}
export class PreferencesTokenStore extends TokenStoreMemory {
  private secure: SecurePreferences = new SecurePreferences();
  async init(context: common.Context): Promise<void> {
    await this.secure.init(context);
    const raw = await this.secure.read('session');
    if (raw) await super.set(JSON.parse(raw));
  }
  async set(session: Object): Promise<void> {
    const previous = JSON.stringify(await super.get());
    await this.secure.write('session', JSON.stringify(session));
    try { await super.set(session); }
    catch (error) {
      await this.secure.write('session', previous === 'null' ? undefined : previous);
      throw error;
    }
  }
  async clear(): Promise<void> { await this.secure.write('session', undefined); await super.clear(); }
}
export class PreferencesSubmissionJournal implements SubmissionJournal {
  private secure: SecurePreferences = new SecurePreferences();
  async init(context: common.Context): Promise<void> { await this.secure.init(context); }
  async load(): Promise<PendingSubmission | undefined> {
    const raw = await this.secure.read('pending');
    return raw ? JSON.parse(raw) as PendingSubmission : undefined;
  }
  async save(value: PendingSubmission | undefined): Promise<void> {
    const previous = await this.load();
    await this.secure.write('pending', value ? JSON.stringify(value) : undefined);
    const saved = await this.load();
    const equal = JSON.stringify(saved) === JSON.stringify(value);
    if (!equal) {
      await this.secure.write('pending', previous ? JSON.stringify(previous) : undefined);
      throw new Error('The pending send could not be stored safely.');
    }
  }
}
/** Local cache is separate from credentials and pending-send records. */
export class PreferencesCache extends CacheMemory {
  private pref: preferences.Preferences | undefined;
  async init(context: common.Context): Promise<void> { this.pref = await preferences.getPreferences(context, { name: 'dsbot_cache_v1' }); }
  private preferenceKey(kind: string, serverId: string, conversationId: string): string { return JSON.stringify([kind, serverId, conversationId]); }
  async getDraft(serverId: string, conversationId: string): Promise<string> {
    if (!this.pref) return super.getDraft(serverId, conversationId);
    return String(await this.pref.get(this.preferenceKey('draft', serverId, conversationId), ''));
  }
  async setDraft(serverId: string, conversationId: string, text: string): Promise<void> {
    if (!this.pref) return super.setDraft(serverId, conversationId, text);
    await this.pref.put(this.preferenceKey('draft', serverId, conversationId), text); await this.pref.flush();
  }
  async clear(serverId?: string): Promise<void> {
    await super.clear(serverId);
    // Unresolved drafts must not be silently removed by a normal cache clear.
    // Native message cache is currently memory-only; durable history is fetched from the host.
  }
}
