import { common } from '@kit.AbilityKit';
import { SecurePreferences } from '../network/Storage';
import type { RelayIdentity } from './native-link';
import type { SavedRelayHost } from './RelayConnection';

function decodeStored<T>(raw:string|undefined,label:string):T|undefined {
 if(!raw)return undefined;
 try{return JSON.parse(raw) as T;}catch{throw new Error('已保存的'+label+'格式异常。现有加密记录未清除。');}
}

export interface RelayPending {
 hostDeviceId: string; deviceId: string; server: string;
 conversationId: string; kind: string; sessionId: string; requestId: string; text: string;
 images?: string[];
}
export interface PhonePrefs { theme: string; lang: string; notify: boolean; }
export interface RelayStateStore {
 identity(): Promise<RelayIdentity | undefined>;
 saveIdentity(identity: RelayIdentity): Promise<void>;
 host(): Promise<SavedRelayHost | undefined>;
 saveHost(host: SavedRelayHost): Promise<void>;
 pending(): Promise<RelayPending | undefined>;
 savePending(value: RelayPending | undefined): Promise<void>;
 drafts?(): Promise<Record<string,string>>;
 saveDrafts?(value: Record<string,string>): Promise<void>;
 resetLocalState?(): Promise<void>;
  phonePrefs?(): Promise<PhonePrefs | undefined>;
  savePhonePrefs?(value: PhonePrefs): Promise<void>;
}
/** The identity private key, relay credential and uncertain sends stay in HUKS encrypted app storage. */
export class RelayStore implements RelayStateStore {
 private secure = new SecurePreferences();
  credentials(): SecurePreferences { return this.secure; }
 async init(context: common.Context): Promise<void> { await this.secure.init(context); }
 async identity(): Promise<RelayIdentity | undefined> {
  const raw=await this.secure.read('relay-identity-v1');return decodeStored<RelayIdentity>(raw,'手机身份');
 }
 async saveIdentity(identity: RelayIdentity): Promise<void> { await this.secure.write('relay-identity-v1',JSON.stringify(identity)); }
 async host(): Promise<SavedRelayHost | undefined> { const raw=await this.secure.read('relay-host-v1');return decodeStored<SavedRelayHost>(raw,'电脑配对'); }
 async saveHost(host: SavedRelayHost): Promise<void> {
  // Explicit fields: a QR's one-time pairing code must never be written here.
  await this.secure.write('relay-host-v1',JSON.stringify({server:host.server,hostDeviceId:host.hostDeviceId,hostKey:host.hostKey,name:host.name}));
 }
 async pending(): Promise<RelayPending | undefined> { const raw=await this.secure.read('relay-pending-v1');return decodeStored<RelayPending>(raw,'待确认消息'); }
 async savePending(value:RelayPending|undefined):Promise<void>{await this.secure.write('relay-pending-v1',value?JSON.stringify(value):undefined);}
 async drafts():Promise<Record<string,string>>{const raw=await this.secure.read('relay-drafts-v1');return decodeStored<Record<string,string>>(raw,'草稿')??{};}
 async saveDrafts(value:Record<string,string>):Promise<void>{await this.secure.write('relay-drafts-v1',JSON.stringify(value));}
  async phonePrefs():Promise<PhonePrefs|undefined>{const raw=await this.secure.read('relay-phone-prefs-v1');return decodeStored<PhonePrefs>(raw,'手机偏好');}
  async savePhonePrefs(value:PhonePrefs):Promise<void>{await this.secure.write('relay-phone-prefs-v1',JSON.stringify({theme:value.theme,lang:value.lang,notify:value.notify===true}));}
 /** Explicit user action only: removes this app's own unreadable encrypted pairing records. */
 async resetLocalState():Promise<void>{
  await this.secure.write('relay-identity-v1',undefined);
  await this.secure.write('relay-host-v1',undefined);
  await this.secure.write('relay-pending-v1',undefined);
  await this.secure.write('relay-drafts-v1',undefined);
 }
}
