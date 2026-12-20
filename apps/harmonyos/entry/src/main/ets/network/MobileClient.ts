/**
 * Full protocol-v1 client, ported from packages/mobile-sdk/index.js (548 lines).
 * Transport (HTTP + WebSocket) is injected so core logic is testable in Node;
 * the ArkUI adapter in TransportKit.ets supplies rcp + webSocket at runtime.
 */
import {
  Attachment, Message, HistoryPage, PartsPage, SearchPage, MessageContext,
  ServerInfo, Pairing, Target, Submission, SubmissionReceipt, ApprovalRequest,
  Device, MobileEvent, CredentialInfo, PluginCatalog, SkillCatalog,
} from './Types';
import {
  MobileError, validateServerUrl, validateTlsPin, requireString,
  validSession, mergeMessages, applyConversationEvent,
} from './Protocol';

import { CancellationSignal, CancellationController } from './Cancellation';

export interface HttpResponse {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  text(): Promise<string>;
  json(): Promise<Object>;
  blob(): Promise<Object>;
}

export interface HttpRequestOptions {
  method: string;
  headers: Record<string, string>;
  body: string | ArrayBuffer | undefined;
  signal: CancellationSignal;
}

export interface HttpTransport {
  /** Set only by a transport that verifies this SPKI pin on every TLS connection. */
  readonly tlsPin?: string;
  fetch(url: string, options: HttpRequestOptions): Promise<HttpResponse>;
}

export type EventListener = (event: MobileEvent) => void;
export type StatusListener = (status: string) => void;

export class TokenStoreMemory {
  private session: Object | null = null;
  async get(): Promise<Object | null> { return this.session ? { ...(this.session as Object) } : null; }
  async set(session: Object): Promise<void> { this.session = { ...session }; }
  async clear(): Promise<void> { this.session = null; }
}

export class CacheMemory {
  private messages: Map<string, Message[]> = new Map();
  private drafts: Map<string, string> = new Map();
  private key(serverId: string, conversationId: string): string { return JSON.stringify([serverId, conversationId]); }
  async getMessages(serverId: string, conversationId: string): Promise<Message[]> {
    return [...(this.messages.get(this.key(serverId, conversationId)) ?? [])];
  }
  async setMessages(serverId: string, conversationId: string, messages: Message[]): Promise<void> {
    this.messages.set(this.key(serverId, conversationId), [...messages]);
  }
  async getDraft(serverId: string, conversationId: string): Promise<string> {
    return this.drafts.get(this.key(serverId, conversationId)) ?? '';
  }
  async setDraft(serverId: string, conversationId: string, text: string): Promise<void> {
    const key = this.key(serverId, conversationId);
    if (text) this.drafts.set(key, text); else this.drafts.delete(key);
  }
  async clear(serverId?: string): Promise<void> {
    for (const map of [this.messages, this.drafts]) {
      if (serverId === undefined) map.clear();
      else for (const key of [...map.keys()]) if (JSON.parse(key)[0] === serverId) map.delete(key);
    }
  }
}

export interface ClientOptions {
  baseUrl: string;
  tokenStore: TokenStoreMemory;
  tlsPin?: string;
  expectedServerId?: string;
  socketTlsPin?: string;
  transport: HttpTransport;
  connectSocket?: (url: string, handlers: SocketHandlers) => SocketHandle;
  allowInsecure?: boolean;
  cache?: CacheMemory;
  requestTimeoutMs?: number;
  reconnectDelayMs?: number;
  reconnectMaxDelayMs?: number;
}

export interface SocketHandlers {
  onOpen: () => void;
  onMessage: (data: string) => void;
  onError: () => void;
  onClose: (code: number) => void;
}

export interface SocketHandle {
  send(text: string): void;
  close(): void;
}

function requestUrl(base: string, path: string): string { return base + '/mobile/v1' + path; }
function now(): number { return Date.now(); }
function sessionExpiry(session: Object): number {
  const value = (session as Record<string, Object>).expiresAt as number | string;
  return typeof value === 'number' ? value : Date.parse(value);
}

export class MobileClient {
  readonly baseUrl: string;
  readonly tlsPin: string | undefined;
  cache: CacheMemory;
  private tokenStore: TokenStoreMemory;
  private transport: HttpTransport;
  private connectSocket: ((url: string, handlers: SocketHandlers) => SocketHandle) | undefined;
  private timeout: number;
  private reconnectDelay: number;
  private reconnectMaxDelay: number;
  private generation: number = 0;
  private disposed: boolean = false;
  private storeQueue: Promise<void> = Promise.resolve();
  private cacheQueue: Promise<void> = Promise.resolve();
  private cacheGeneration: number = 0;
  private refreshing: { generation: number; promise: Promise<Object> } | null = null;
  private controllers: Set<CancellationController> = new Set();
  private connections: Set<{ close(): void }> = new Set();
  private serverId: string | null = null;
  private expectedServerId: string | undefined;

  constructor(options: ClientOptions) {
    this.baseUrl = validateServerUrl(options.baseUrl, options.allowInsecure ?? false);
    this.tlsPin = options.tlsPin === undefined ? undefined : validateTlsPin(options.tlsPin);
    if (this.tlsPin !== undefined && !this.baseUrl.startsWith('https:')) {
      throw new MobileError('insecure_url', 'A pinned computer identity requires HTTPS.');
    }
    if (this.tlsPin !== undefined && (options.transport.tlsPin !== this.tlsPin ||
        (options.connectSocket !== undefined && options.socketTlsPin !== this.tlsPin))) {
      throw new MobileError('missing_pinned_transport', 'This transport cannot verify the pairing public key. Use a trusted HTTPS host until pinned TLS is available.');
    }
    this.expectedServerId = options.expectedServerId;
    this.tokenStore = options.tokenStore;
    this.transport = options.transport;
    this.connectSocket = options.connectSocket;
    this.cache = options.cache ?? new CacheMemory();
    this.timeout = Math.max(1, options.requestTimeoutMs ?? 45000);
    this.reconnectDelay = Math.max(1, options.reconnectDelayMs ?? 750);
    this.reconnectMaxDelay = Math.max(this.reconnectDelay, options.reconnectMaxDelayMs ?? 15000);
  }

  private assertCurrent(generation: number = this.generation): void {
    if (this.disposed) throw new MobileError('disposed', 'This connection has been closed.');
    if (generation !== this.generation) throw new MobileError('session_changed', 'The device session has changed.');
  }

  private store(operation: () => Promise<void>): Promise<void> {
    const result = this.storeQueue.then(operation);
    this.storeQueue = result.catch(() => {});
    return result;
  }

  private async session(generation: number = this.generation): Promise<Object> {
    this.assertCurrent(generation);
    await this.storeQueue;
    const session = await this.tokenStore.get();
    this.assertCurrent(generation);
    if (!session) throw new MobileError('unauthorized', 'Pair this device with your server.', 401);
    validSession(session);
    const s = session as Record<string, Object>;
    if (s.tlsPin !== this.tlsPin) throw new MobileError('server_changed', 'The computer identity has changed. Pair this device again.');
    if (s.serverUrl && s.serverUrl !== this.baseUrl) throw new MobileError('server_changed', 'These device credentials belong to a different server address. Pair this address separately.');
    if (this.serverId && this.serverId !== s.serverId) throw new MobileError('server_changed', 'The server identity has changed. Pair this device again.');
    return session;
  }

  private async validSession(generation: number): Promise<Object> {
    if (!this.serverId) await this.info();
    const session = await this.session(generation);
    return sessionExpiry(session) <= now() + 15000 ? this.refresh((session as Record<string, Object>).accessToken as string, generation) : session;
  }

  private refresh(staleToken: string, generation: number = this.generation): Promise<Object> {
    this.assertCurrent(generation);
    if (this.refreshing?.generation === generation) return this.refreshing.promise;
    const promise = (async (): Promise<Object> => {
      const current = await this.session(generation);
      const c = current as Record<string, Object>;
      if (c.accessToken !== staleToken) return current;
      try {
        const refreshed = validSession(await this.request('/auth/refresh', {
          method: 'POST', json: { refreshToken: c.refreshToken }, auth: false,
        }, generation)) as Record<string, Object>;
        const session: Record<string, Object> = {
          ...refreshed, serverUrl: this.baseUrl,
          tlsPin: this.tlsPin ? this.tlsPin : undefined,
        };
        if (session.serverId !== c.serverId || session.deviceId !== c.deviceId) {
          throw new MobileError('server_changed', 'The refreshed device identity did not match.');
        }
        await this.store(async () => { this.assertCurrent(generation); await this.tokenStore.set(session); });
        this.assertCurrent(generation);
        return session;
      } catch (error) {
        const e = error as MobileError;
        if ((e.status === 401 || e.status === 403) && generation === this.generation) {
          await this.store(async () => { this.assertCurrent(generation); await this.tokenStore.clear(); });
        }
        throw error;
      }
    })();
    this.refreshing = { generation, promise };
    return promise.finally(() => { if (this.refreshing?.promise === promise) this.refreshing = null; });
  }

  private async request(path: string, options: {
    method?: string; json?: Object; body?: string | ArrayBuffer; mediaType?: string;
    auth?: boolean; retry?: boolean; binary?: boolean; timeoutMs?: number; signal?: CancellationSignal;
  } = {}, generation: number = this.generation): Promise<Object> {
    this.assertCurrent(generation);
    const method = options.method ?? 'GET';
    const auth = options.auth ?? true;
    const retry = options.retry ?? true;
    const binary = options.binary ?? false;
    const timeoutMs = options.timeoutMs ?? this.timeout;
    const session = auth ? await this.validSession(generation) : null;
    this.assertCurrent(generation);
    if (options.signal?.aborted) throw new MobileError('cancelled', 'The request was cancelled.');
    const controller = new CancellationController();
    const cancel = (): void => { controller.abort(); };
    options.signal?.addEventListener('abort', cancel);
    this.controllers.add(controller);
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers: Record<string, string> = { Accept: binary ? '*/*' : 'application/json' };
    if (session) headers.Authorization = 'Bearer ' + (session as Record<string, Object>).accessToken;
    if (options.json !== undefined) headers['Content-Type'] = 'application/json';
    else if (options.mediaType) headers['Content-Type'] = options.mediaType;
    try {
      const body = options.json !== undefined ? JSON.stringify(options.json) : options.body;
      const response = await this.transport.fetch(requestUrl(this.baseUrl, path), {
        method, headers, body, signal: controller.signal,
      });
      this.assertCurrent(generation);
      if (response.status === 401 && session && retry) {
        await this.refresh((session as Record<string, Object>).accessToken as string, generation);
        return this.request(path, { ...options, retry: false }, generation);
      }
      if (controller.signal.aborted) throw new Error('The request was cancelled or timed out.');
      if (response.ok && binary) {
        const bytes = await response.blob();
        this.assertCurrent(generation);
        if (controller.signal.aborted) throw new Error('The request was cancelled or timed out.');
        return bytes;
      }
      if (response.status === 204) return {};
      let value: Object;
      try { value = await response.json(); }
      catch { throw new MobileError('invalid_response', 'The server returned an unreadable response.', response.status); }
      this.assertCurrent(generation);
      if (!response.ok) {
        const v = value as Record<string, Object>;
        const err = v.error as Record<string, Object> | undefined;
        throw new MobileError(err?.code as string || 'request_failed', err?.message as string || 'The server could not complete this request.', response.status);
      }
      return value;
    } catch (error) {
      this.assertCurrent(generation);
      if (options.signal?.aborted) throw new MobileError('cancelled', 'The request was cancelled.');
      if (error instanceof MobileError) throw error;
      if (controller.signal.aborted) throw new MobileError('timeout', 'The server did not respond in time. Check the request status before retrying a submission.');
      throw new MobileError('network_error', 'Could not reach the server. Check your connection and server address.');
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', cancel);
      this.controllers.delete(controller);
    }
  }

  async info(): Promise<ServerInfo> {
    const value = await this.request('/info', { auth: false }) as Record<string, Object>;
    if (value.protocolVersion !== 1) throw new MobileError('incompatible_protocol', 'This app and server use different mobile protocol versions. Update them together.');
    requireString(value.serverId, 'Server identity');
    if ((this.serverId && this.serverId !== value.serverId) ||
        (this.expectedServerId && this.expectedServerId !== value.serverId)) {
      throw new MobileError('server_changed', 'The server identity has changed. Pair this device again.');
    }
    this.serverId = value.serverId as string;
    return value as unknown as ServerInfo;
  }

  async pair(code: string, deviceName: string): Promise<Pairing> {
    requireString(code, 'Pairing code');
    requireString(deviceName, 'Device name');
    if (!this.serverId) await this.info();
    return await this.request('/pairings', { method: 'POST', auth: false, json: { code, deviceName } }) as unknown as Pairing;
  }

  async completePairing(claimToken: string): Promise<Object> {
    requireString(claimToken, 'Pairing claim');
    const generation = this.generation;
    if (!this.serverId) await this.info();
    const value = await this.request('/pairings/complete', { method: 'POST', auth: false, json: { claimToken } }, generation) as Record<string, Object>;
    if (value.status === 'pending') return value;
    validSession(value);
    if (value.serverId !== this.serverId) throw new MobileError('server_changed', 'The pairing response came from a different server.');
    const session = { ...value, serverUrl: this.baseUrl, tlsPin: this.tlsPin ? this.tlsPin : undefined };
    this.assertCurrent(generation);
    const pairedGeneration = ++this.generation;
    for (const connection of [...this.connections]) connection.close();
    for (const controller of this.controllers) controller.abort();
    await this.store(async () => { this.assertCurrent(pairedGeneration); await this.tokenStore.set(session); });
    this.assertCurrent(pairedGeneration);
    return session;
  }

  async deviceIdentity(): Promise<{ serverId: string; deviceId: string }> {
    const value = await this.session() as Record<string, Object>;
    return { serverId: value.serverId as string, deviceId: value.deviceId as string };
  }
  state(): Promise<Object> { return this.request('/state'); }
  conversations(): Promise<Object> { return this.request('/conversations'); }
  parts(conversationId: string): Promise<PartsPage> {
    return this.request('/actions', { method: 'POST', json: { endpoint: 'parts', payload: { conversationId: requireString(conversationId, 'Conversation') } } }) as Promise<PartsPage>;
  }
  async search(conversationId: string, query: string, options: { cursor?: string; limit?: number } = {}): Promise<SearchPage> {
    return await this.request('/actions', { method: 'POST', json: { endpoint: 'search', payload: { ...options, conversationId: requireString(conversationId, 'Conversation'), query: requireString(query, 'Search query') } } }) as unknown as SearchPage;
  }
  async context(conversationId: string, sessionId: string, seq: number, options: { limit?: number } = {}): Promise<MessageContext> {
    const generation = this.generation;
    const session = await this.session(generation);
    const page = await this.request('/actions', { method: 'POST', json: { endpoint: 'context', payload: { ...options, conversationId, sessionId, seq } } }, generation) as unknown as MessageContext;
    this.assertCurrent(generation);
    await this.cacheMessages((session as Record<string, Object>).serverId as string, conversationId, (old) => mergeMessages(old, page.messages), generation);
    return page;
  }
  settings(): Promise<Object> { return this.action('settings-describe'); }
  updateSettings(ns: string, patch: Object, expectedRevision: number): Promise<Object> {
    return this.request('/actions', { method: 'POST', json: { endpoint: 'settings-update', payload: { ns, patch, expectedRevision } } });
  }
  credentials(refs: string[]): Promise<Object> {
    return this.request('/actions', { method: 'POST', json: { endpoint: 'credentials-describe', payload: { refs } } });
  }
  setCredential(ref: string, value: string): Promise<Object> {
    return this.request('/actions', { method: 'POST', json: { endpoint: 'credentials-set', payload: { ref, value } } });
  }
  approvals(): Promise<Object> { return this.action('approvals'); }
  resolveApproval(id: string, decision: string): Promise<Object> {
    if (decision !== 'allowed-once' && decision !== 'rejected') throw new MobileError('invalid_input', 'Choose Allow once or Reject for this request.');
    return this.request('/actions', { method: 'POST', json: { endpoint: 'approval-resolve', payload: { id, decision } } });
  }
  plugins(): Promise<PluginCatalog> { return this.action('plugins-list') as Promise<PluginCatalog>; }
  skills(conversationId?: string): Promise<SkillCatalog> {
    return this.request('/actions', { method: 'POST', json: { endpoint: 'skills-list', payload: conversationId ? { conversationId } : {} } }) as Promise<SkillCatalog>;
  }

  private async cacheMessages(serverId: string, conversationId: string, update: (m: Message[]) => Message[], generation: number): Promise<void> {
    const cacheGeneration = this.cacheGeneration;
    const result = this.cacheQueue.then(async () => {
      this.assertCurrent(generation);
      if (cacheGeneration !== this.cacheGeneration) return;
      const current = await this.cache.getMessages(serverId, conversationId);
      this.assertCurrent(generation);
      if (cacheGeneration !== this.cacheGeneration) return;
      await this.cache.setMessages(serverId, conversationId, update(current));
    });
    this.cacheQueue = result.catch(() => {});
    return result;
  }

  async messages(conversationId: string, options: { cursor?: string; limit?: number } = {}): Promise<HistoryPage> {
    const generation = this.generation;
    const session = await this.session(generation);
    const query: string[] = [];
    if (options.cursor) query.push('cursor=' + encodeURIComponent(options.cursor));
    if (options.limit != null) query.push('limit=' + options.limit);
    const suffix = query.length ? '?' + query.join('&') : '';
    const page = await this.request('/conversations/' + encodeURIComponent(conversationId) + '/messages' + suffix, {}, generation) as unknown as HistoryPage;
    await this.cacheMessages((session as Record<string, Object>).serverId as string, conversationId, (old) => mergeMessages(old, page.messages), generation);
    return page;
  }

  target(conversationId: string): Promise<Target> {
    return this.request('/conversations/' + encodeURIComponent(requireString(conversationId, 'Conversation')) + '/target') as Promise<Target>;
  }
  submit(submission: Submission): Promise<SubmissionReceipt> {
    for (const key of ['conversationId', 'sessionId', 'requestId']) requireString((submission as unknown as Record<string, Object>)[key], key);
    return this.request('/submissions', { method: 'POST', json: submission }) as Promise<SubmissionReceipt>;
  }
  submission(requestId: string): Promise<SubmissionReceipt> {
    return this.request('/submissions/' + encodeURIComponent(requireString(requestId, 'Request identifier'))) as Promise<SubmissionReceipt>;
  }
  cancel(conversationId: string): Promise<Object> {
    return this.request('/conversations/' + encodeURIComponent(conversationId) + '/cancel', { method: 'POST', json: {} });
  }
  action(endpoint: string, payload: Object = {}): Promise<Object> {
    return this.request('/actions', { method: 'POST', json: { endpoint, payload } });
  }
  mutateSettings(ns: string, ops: Object[], expectedRevision: number): Promise<Object> {
    return this.action('settings-mutate', { ns: requireString(ns, 'Settings namespace'), ops: ops, expectedRevision: expectedRevision });
  }
  unsetCredential(ref: string): Promise<Object> { return this.action('credentials-unset', { ref: requireString(ref, 'Credential reference') }); }
  setPluginEnabled(id: string, enabled: boolean): Promise<Object> {
    return this.action('plugins-set-enabled', { id: requireString(id, 'Plugin'), enabled: enabled });
  }
  setBundleEnabled(id: string, enabled: boolean): Promise<Object> {
    return this.action('bundle-set-enabled', { id: requireString(id, 'Bundle'), enabled: enabled });
  }
  upload(options: { conversationId: string; sessionId: string; name: string; mediaType: string; body: ArrayBuffer }): Promise<Attachment> {
    const query = 'conversationId=' + encodeURIComponent(requireString(options.conversationId, 'Conversation')) +
      '&sessionId=' + encodeURIComponent(requireString(options.sessionId, 'Session')) +
      '&name=' + encodeURIComponent(requireString(options.name, 'File name')) +
      '&mediaType=' + encodeURIComponent(requireString(options.mediaType, 'Media type'));
    return this.request('/uploads?' + query, { method: 'POST', body: options.body, mediaType: options.mediaType }) as Promise<Attachment>;
  }
  transcribe(options: { name: string; mediaType: string; body: ArrayBuffer; signal?: CancellationSignal }): Promise<Object> {
    const query = 'name=' + encodeURIComponent(requireString(options.name, 'File name')) +
      '&mediaType=' + encodeURIComponent(requireString(options.mediaType, 'Media type'));
    return this.request('/transcriptions?' + query, { method: 'POST', body: options.body, mediaType: options.mediaType, timeoutMs: 125000, signal: options.signal });
  }
  attachment(conversationId: string, sessionId: string, attachmentId: string, options: { seq?: number; signal?: CancellationSignal } = {}): Promise<Object> {
    let query = 'conversationId=' + encodeURIComponent(requireString(conversationId, 'Conversation')) +
      '&sessionId=' + encodeURIComponent(requireString(sessionId, 'Session'));
    if (options.seq !== undefined) {
      if (!Number.isSafeInteger(options.seq) || options.seq < 0) throw new MobileError('invalid_sequence', 'An exact message sequence is required.');
      query += '&seq=' + options.seq;
    }
    return this.request('/attachments/' + encodeURIComponent(requireString(attachmentId, 'Attachment')) + '?' + query, { binary: true, signal: options.signal });
  }
  download(path: string): Promise<Object> {
    const match = /^\/mobile\/v1\/attachments\/([^/?#]+)(?:\?[^#]*)?$/.exec(path);
    let id: string = '';
    try { if (match) id = decodeURIComponent(match[1]); } catch { id = ''; }
    if (!id || !/^[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)?$/.test(id)) {
      throw new MobileError('invalid_download', 'The attachment download address is invalid.');
    }
    return this.request(path.slice('/mobile/v1'.length), { binary: true });
  }
  devices(): Promise<Object> { return this.request('/devices'); }
  revokeDevice(deviceId: string): Promise<Object> {
    return this.request('/devices/' + encodeURIComponent(deviceId), { method: 'DELETE' });
  }
  markRead(conversationId: string, seq: number): Promise<Object> {
    return this.request('/read-markers', { method: 'POST', json: { conversationId, seq } });
  }

  async clearCachedData(): Promise<void> {
    const session = await this.session();
    this.cacheGeneration++;
    const result = this.cacheQueue.then(() => this.cache.clear((session as Record<string, Object>).serverId as string));
    this.cacheQueue = result.catch(() => {});
    await result;
  }
  async getCachedMessages(conversationId: string): Promise<Message[]> {
    const session = await this.session();
    await this.cacheQueue;
    return this.cache.getMessages((session as Record<string, Object>).serverId as string, conversationId);
  }
  async getDraft(conversationId: string): Promise<string> {
    const session = await this.session();
    return this.cache.getDraft((session as Record<string, Object>).serverId as string, conversationId);
  }
  async setDraft(conversationId: string, text: string): Promise<void> {
    const session = await this.session();
    return this.cache.setDraft((session as Record<string, Object>).serverId as string, conversationId, text);
  }

  connect(options: {
    conversationId: string;
    after?: number | string;
    onEvent: EventListener;
    onStatus?: StatusListener;
    onError?: (error: Error) => void;
  }): { close(): void } {
    this.assertCurrent();
    requireString(options.conversationId, 'Conversation');
    if (!this.connectSocket) throw new MobileError('missing_websocket', 'This runtime needs a WebSocket implementation.');
    const onStatus = options.onStatus ?? (() => {});
    const onError = options.onError ?? (() => {});
    const generation = this.generation;
    let stopped = false;
    let socket: SocketHandle | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let handshake: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;
    let refreshNext = false;
    let sentToken: string | undefined;
    let after = options.after;
    const active = (): boolean => !stopped && !this.disposed && generation === this.generation;
    const emitError = (error: Error): void => { if (active()) onError(error); };
    const finish = (status: string): void => {
      if (stopped) return;
      stopped = true;
      if (timer) clearTimeout(timer);
      if (handshake) clearTimeout(handshake);
      this.connections.delete(connection);
      const current = socket;
      socket = null;
      if (current) current.close();
      onStatus(status);
    };
    const connection = { close: (): void => finish('closed') };
    const schedule = (): void => {
      if (!active() || timer) return;
      onStatus('reconnecting');
      const delay = Math.min(this.reconnectMaxDelay, this.reconnectDelay * Math.pow(2, Math.min(attempts++, 8)));
      timer = setTimeout(() => { timer = null; void open(); }, delay);
    };
    const open = async (): Promise<void> => {
      if (!active()) return;
      onStatus(attempts ? 'reconnecting' : 'connecting');
      try {
        const session = refreshNext ? await this.refresh(sentToken ?? '', generation) : await this.validSession(generation);
        refreshNext = false;
        if (!active()) return;
        sentToken = (session as Record<string, Object>).accessToken as string;
        const wsUrl = this.baseUrl.replace(/^http/, 'ws') + '/mobile/v1/events';
        const currentActive = (): boolean => active() && socket === current;
        const current = this.connectSocket(wsUrl, {
          onOpen: () => {
            if (!currentActive()) { current.close(); return; }
            current.send(JSON.stringify({ type: 'auth', token: sentToken, conversationId: options.conversationId, ...(after == null ? {} : { after }) }));
          },
          onMessage: (data: string) => {
            if (!currentActive()) return;
            let event: MobileEvent;
            try { event = JSON.parse(data) as MobileEvent; }
            catch { emitError(new MobileError('invalid_event', 'The server sent an unreadable event.')); return; }
            if (!event || !['ready', 'delta', 'message', 'reset', 'status', 'error'].includes(event.type)) return;
            if (event.conversationId && event.conversationId !== options.conversationId) return;
            if (event.type === 'ready') { if (handshake) clearTimeout(handshake); attempts = 0; onStatus('connected'); }
            if (event.eventSeq != null) after = event.eventSeq;
            if (event.type === 'error') {
              const code = String(event.error?.code || '').toLowerCase();
              if (['unauthorized', 'token_expired', 'invalid_token'].includes(code)) { refreshNext = true; current.close(); return; }
            }
            if (event.type === 'reset' || event.type === 'message') {
              void this.cacheMessages((session as Record<string, Object>).serverId as string, options.conversationId, (old) => applyConversationEvent(old, event), generation).catch(emitError);
            }
            try { options.onEvent(event); } catch (error) { emitError(error as Error); }
          },
          onError: () => { if (currentActive()) current.close(); },
          onClose: (code: number) => {
            if (!currentActive()) return;
            if (handshake) clearTimeout(handshake);
            socket = null;
            if (code === 4401 || code === 4403) refreshNext = true;
            schedule();
          },
        });
        socket = current;
        handshake = setTimeout(() => { if (currentActive()) current.close(); }, Math.min(this.timeout, 20000));
      } catch (error) {
        if (!active()) return;
        emitError(error as Error);
        const e = error as MobileError;
        if (e.status === 401 || e.status === 403 || ['unauthorized', 'server_changed', 'invalid_session'].includes(e.code)) finish('unauthorized');
        else schedule();
      }
    };
    this.connections.add(connection);
    void open();
    return connection;
  }

  async logout(): Promise<void> {
    this.generation++;
    for (const connection of [...this.connections]) connection.close();
    for (const controller of this.controllers) controller.abort();
    await this.store(() => this.tokenStore.clear());
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation++;
    for (const connection of [...this.connections]) connection.close();
    for (const controller of this.controllers) controller.abort();
  }
}
