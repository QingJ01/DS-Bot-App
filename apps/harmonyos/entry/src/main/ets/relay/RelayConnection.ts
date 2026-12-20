import { RelayTransport, SecureTransport, RpcClient, generateKeyPair, deviceIdFor, randomToken, parsePairingUri } from './native-link';
import type { RelayIdentity, PairOffer, LinkSocket } from './native-link';

export interface SavedRelayHost { server: string; hostDeviceId: string; hostKey: string; name: string; }
export interface RelayHello { api: number; apiMin?: number; capabilities?: string[]; version?: string; boot?: string; seq?: number; }
export interface BotResult<T> { ok: boolean; value?: T; error?: { code?: string; message?: string }; }
export interface LinkCloseDiagnostic { code:string; nativeCode?:string; closeCode?:number; }
export interface RelayFeed { event: string; data: Object; seq?: number; }
export interface RelayOptions { createSocket: (address: string) => LinkSocket; allowLoopback?: boolean; timeoutMs?: number; }

export function createRelayIdentity(): RelayIdentity {
  const keys = generateKeyPair();
  return { deviceId: deviceIdFor(keys.publicKey), publicKey: keys.publicKey, privateKey: keys.privateKey, accessToken: randomToken() };
}
/** Parse the official pairing format without depending on the platform URL implementation. */
export function parsePhoneOffer(input: string, allowLoopback = false): PairOffer {
  if (input.length > 16384) throw new Error('配对链接过长，请在电脑端重新生成。');
  let text = input.trim();
  if (/^https?:\/\//i.test(text)) {
    const fragment = text.indexOf('#pair=');
    if (fragment < 0) throw new Error('请扫描电脑端的手机配对二维码，不是普通网页地址。');
    try { text = decodeURIComponent(text.slice(fragment + 6)); }
    catch { throw new Error('配对链接编码无效，请重新生成二维码。'); }
  }
  const match = /^dsbot:\/\/pair\/?\?([^#]*)$/i.exec(text);
  if (!match) throw new Error('未识别手机配对格式（需要 dsbot://pair），请在电脑「连接 → 手机」重新生成二维码。');
  const fields: Record<string, string> = Object.create(null);
  for (const entry of match[1].split('&')) {
    if (!entry) continue;
    const separator = entry.indexOf('=');
    let key: string, value: string;
    try {
      key = decodeURIComponent((separator < 0 ? entry : entry.slice(0, separator)).replace(/\+/g, ' '));
      value = decodeURIComponent((separator < 0 ? '' : entry.slice(separator + 1)).replace(/\+/g, ' '));
    } catch { throw new Error('配对链接编码无效，请重新生成二维码。'); }
    if (Object.prototype.hasOwnProperty.call(fields, key)) throw new Error('配对链接包含重复字段，已拒绝。');
    fields[key] = value;
  }
  if (fields.v !== '1') throw new Error('不支持此配对协议版本，请更新手机端。');
  if (fields.device === 'browser') throw new Error('这是浏览器配对链接，请使用电脑端「手机」的二维码。');
  if (fields.device !== undefined) throw new Error('配对设备类型无效，请重新生成手机二维码。');
  for (const key of ['server', 'host', 'key', 'code']) {
    if (!fields[key]) throw new Error('配对信息缺少必要字段：' + key + '。');
  }
  if (fields.code.length > 128) throw new Error('配对码长度无效，请重新生成。');
  validateRelayServer(fields.server, allowLoopback);
  let derived: string;
  try { derived = deviceIdFor(fields.key); }
  catch { throw new Error('二维码中的电脑公钥格式无效，已拒绝连接。'); }
  if (derived !== fields.host) throw new Error('二维码中的电脑公钥与身份标识不一致，已拒绝连接。');
  return { server: fields.server, hostDeviceId: fields.host, hostKey: fields.key, code: fields.code, name: (fields.name ?? '').slice(0, 64) };
}
export function validateRelayServer(address: string, allowLoopback = false): void {
  const match = /^(wss?):\/\/(\[[0-9a-fA-F:.]+\]|[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?)(?::([0-9]{1,5}))?(\/[^\s?#]*)?(\?[^\s#]*)?$/i.exec(address);
  if (!match) throw new Error('中继地址无效；需要不含账号密码的 wss:// 地址。');
  const hostname = match[2].toLowerCase();
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  if (match[1].toLowerCase() !== 'wss' && !(allowLoopback && local)) throw new Error('中继连接必须使用安全的 WSS 协议。');
  if (match[3] !== undefined && (Number(match[3]) < 1 || Number(match[3]) > 65535)) throw new Error('中继端口无效。');
}
export class RelayConnection {
  private rpc: RpcClient | undefined;
  private lastClose:LinkCloseDiagnostic={code:''};
  private generation = 0;
  private detachEvent: (() => void) | undefined;
  private detachClose: (() => void) | undefined;
  private events: Set<(event: RelayFeed) => void> = new Set();
  private closes: Set<() => void> = new Set();
  constructor(private options: RelayOptions) {}
  async connect(host: SavedRelayHost, identity: RelayIdentity, pairingCode?: string, accountToken?: string): Promise<RelayHello> {
    await this.close();
    const generation = this.generation;
    validateRelayServer(host.server, this.options.allowLoopback);
    if (deviceIdFor(host.hostKey) !== host.hostDeviceId || deviceIdFor(identity.publicKey) !== identity.deviceId) {
      throw Object.assign(new Error('The device identity does not match its public key.'),{code:'IDENTITY_MISMATCH'});
    }
    let socket:LinkSocket|undefined;
    const relay = new RelayTransport(host.server, {
      deviceId: identity.deviceId, identityKey: identity.publicKey, accessToken: identity.accessToken, accountToken,
      targetDeviceId: host.hostDeviceId, createSocket: (address:string)=>{socket=this.options.createSocket(address);return socket;},
      handshakeTimeoutMs: this.options.timeoutMs ?? 15000
    });
    const secure = new SecureTransport(relay, identity, { deviceId: host.hostDeviceId, identityKey: host.hostKey }, {
      hello: { name: 'Mate70 Pro · HarmonyOS', pairingCode: pairingCode }, handshakeTimeoutMs: this.options.timeoutMs ?? 15000
    });
    const rpc = new RpcClient(secure, this.options.timeoutMs ?? 30000);
    this.rpc = rpc;
    this.detachEvent = rpc.onEvent(event => { if (this.generation === generation) for (const listener of this.events) listener(event); });
    this.detachClose = rpc.onClose(() => {
      if(this.generation!==generation)return;
      const reason=relay.closeReason as {code?:string}|undefined;
      this.lastClose={code:reason?.code||'TRANSPORT_CLOSED',nativeCode:socket?.lastErrorCode,closeCode:socket?.lastCloseCode};
      for(const listener of this.closes)listener();
    });
    try {
      await rpc.connect();
      if (generation !== this.generation) throw new Error('The pairing attempt was cancelled.');
      const hello = await this.call<RelayHello>('hello');
      if (hello.api !== 1) throw Object.assign(new Error('The computer uses an incompatible phone API version.'),{code:'API_INCOMPATIBLE'});
      this.lastClose={code:''};
      return hello;
    } catch (error) {
      const code=(error as {code?:string})?.code;
      const relayCode=(relay.closeReason as {code?:string}|undefined)?.code;
      const failureCode=relayCode||code||'CONNECTION_FAILED';
      this.lastClose={code:failureCode,nativeCode:socket?.lastErrorCode,closeCode:socket?.lastCloseCode};
      if (this.rpc === rpc) await this.close(); else await rpc.close();
      if(error instanceof Error)Object.assign(error,{code:failureCode});
      throw error;
    }
  }
  async call<T = Object>(endpoint: string, payload: Object = {}): Promise<T> {
    const rpc = this.rpc;
    if (!rpc) throw new Error('Connect to the computer first.');
    const generation = this.generation;
    const result = await rpc.rpc<BotResult<T>>('bot', { endpoint, payload });
    if (generation !== this.generation) throw new Error('The connection changed. The previous response was discarded.');
    if (!result || result.ok !== true) {
      const error = new Error(result?.error?.message || 'The computer rejected the request.');
      Object.assign(error, { code: result?.error?.code || 'REMOTE_REJECTED' });
      throw error;
    }
    return result.value as T;
  }
  closeDiagnostic():LinkCloseDiagnostic{return {...this.lastClose};}
  isLive():boolean{return Boolean(this.rpc&&(this.rpc.getStats() as {connected?:boolean}).connected);}
  probe(timeoutMs=2500):void{this.rpc?.probe(timeoutMs);}
  onEvent(listener: (event: RelayFeed) => void): () => void { this.events.add(listener); return () => this.events.delete(listener); }
  onClose(listener: () => void): () => void { this.closes.add(listener); return () => this.closes.delete(listener); }
  async close(): Promise<void> {
    this.generation++;
    this.detachEvent?.(); this.detachEvent = undefined;
    this.detachClose?.(); this.detachClose = undefined;
    const current = this.rpc; this.rpc = undefined;
    if (current) await current.close();
  }
}
