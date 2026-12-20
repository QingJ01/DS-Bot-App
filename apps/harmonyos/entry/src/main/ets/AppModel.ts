/**
 * Application model: bridges MobileClient to ArkUI pages.
 * Holds observable state for pairing, conversations, history and submissions.
 * Kept free of UI kit imports so its state transitions can be Node-tested.
 */
import { MobileClient, ClientOptions, TokenStoreMemory, CacheMemory, HttpTransport, SocketHandle, SocketHandlers } from './network/MobileClient';
import { Conversation, Message, MobileEvent } from './network/Types';
import { errorText, applyConversationEvent, mergeMessages } from './network/Protocol';
import { SubmissionQueue, SubmissionJournal, MemorySubmissionJournal } from './network/SubmissionQueue';

/** Injected native dependencies, supplied by the ArkUI page (transport + persistence). */
export interface NativeDeps {
  transport: HttpTransport;
  connectSocket?: (url: string, handlers: SocketHandlers) => SocketHandle;
  tokenStore: TokenStoreMemory;
  cache: CacheMemory;
  journal?: SubmissionJournal;
  requestId?: () => string;
  socketTlsPin?: string;
}

export interface AppState {
  host: string;
  serverId: string;
  tlsPin: string;
  code: string;
  serverName: string;
  claimToken: string;
  paired: boolean;
  approved: boolean;
  busy: boolean;
  pending: boolean;
  status: string;
  conversations: Conversation[];
  selectedId: string;
  selectedName: string;
  history: Message[];
  cursor: string;
  draft: string;
}

export function initialState(): AppState {
  return {
    host: '', serverId: '', tlsPin: '', code: '', serverName: '', claimToken: '',
    paired: false, approved: false, busy: false, pending: false,
    status: 'Connect to your desktop to begin.', conversations: [],
    selectedId: '', selectedName: '', history: [], cursor: '', draft: '',
  };
}

export class AppModel {
  state: AppState = initialState();
  private client: MobileClient | undefined;
  private socket: { close(): void } | undefined;
  private onUpdate: () => void = () => {};
  private deps: NativeDeps | undefined;
  private queue: SubmissionQueue = new SubmissionQueue(new MemorySubmissionJournal());
  private draftQueue: Promise<void> = Promise.resolve();

  constructor(onUpdate: () => void) { this.onUpdate = onUpdate; }

  activeClient(): MobileClient | undefined { return this.client; }
  snapshot(): AppState { return { ...this.state }; }
  setField(field: 'host' | 'serverId' | 'tlsPin' | 'code' | 'draft', value: string): void {
    if (this.state.paired && field !== 'draft') return;
    if ((field === 'host' || field === 'serverId' || field === 'tlsPin') && this.state[field] !== value) {
      this.client?.dispose(); this.client = undefined; this.state.serverName = '';
    }
    this.state[field] = value;
    if (field === 'draft' && this.client && this.state.selectedId) {
      const client = this.client, conversationId = this.state.selectedId;
      this.draftQueue = this.draftQueue.then(() => client.setDraft(conversationId, value)).catch((error: Error) => {
        this.state.status = error.message; this.emit();
      });
    }
    this.emit();
  }
  private emit(): void { this.onUpdate(); }

  /** Pages call this to bind native transport + persistence before pairing. */
  configure(deps: NativeDeps): void {
    this.deps = deps;
    this.queue = new SubmissionQueue(deps.journal ?? new MemorySubmissionJournal());
  }

  async restorePending(): Promise<void> {
    await this.queue.restore();
    this.state.pending = this.queue.pending !== undefined;
    if (this.queue.pending) {
      this.state.selectedId = this.queue.pending.submission.conversationId;
      this.state.draft = this.queue.pending.submission.text;
    }
    this.emit();
  }

  private async ensureClient(): Promise<MobileClient> {
    if (this.client) return this.client;
    const s = this.state;
    const deps = this.deps;
    if (!deps) throw new Error('Native transport is not configured.');
    const options: ClientOptions = {
      baseUrl: s.host, tokenStore: deps.tokenStore, cache: deps.cache,
      expectedServerId: s.serverId || undefined, socketTlsPin: deps.socketTlsPin,
      ...(s.tlsPin ? { tlsPin: s.tlsPin } : {}),
      transport: deps.transport, connectSocket: deps.connectSocket,
    };
    const client = new MobileClient(options);
    this.client = client;
    return client;
  }

  async info(): Promise<void> {
    const s = this.state;
    s.busy = true; s.status = 'Checking host identity…'; this.emit();
    try {
      const client = await this.ensureClient();
      const info = await client.info();
      s.serverName = info.name ?? 'DS Bot desktop';
      s.status = 'Host verified: ' + info.serverId + '. Enter the pairing code.';
    } catch (error) {
      s.status = errorText(error as Error);
    } finally { s.busy = false; this.emit(); }
  }

  async resumePaired(): Promise<void> {
    if (this.state.busy || !this.deps) return;
    const stored = await this.deps.tokenStore.get() as { serverId?: string; serverUrl?: string; tlsPin?: string } | null;
    if (!stored || stored.serverUrl !== this.state.host || stored.serverId !== this.state.serverId ||
        stored.tlsPin !== (this.state.tlsPin || undefined)) return;
    this.state.busy = true; this.emit();
    try {
      const client = await this.ensureClient();
      await client.info();
      const page = await client.conversations() as { conversations: Conversation[] };
      this.state.conversations = page.conversations ?? [];
      this.state.paired = true; this.state.approved = true;
      this.state.status = 'Connected using the saved device pairing.';
    } catch (error) { this.state.status = errorText(error as Error); }
    finally { this.state.busy = false; this.emit(); }
  }

  async pair(): Promise<void> {
    const s = this.state;
    s.busy = true; s.status = 'Pairing…'; this.emit();
    try {
      const client = await this.ensureClient();
      const pairing = await client.pair(s.code, 'HarmonyOS phone');
      s.claimToken = pairing.claimToken;
      s.paired = true;
      s.code = '';
      s.status = 'Approve this phone on your desktop, then check approval.';
    } catch (error) { s.status = errorText(error as Error); }
    finally { s.busy = false; this.emit(); }
  }

  async checkApproval(): Promise<void> {
    const s = this.state;
    const client = this.client;
    if (!client || !s.claimToken) return;
    s.busy = true; this.emit();
    try {
      const result = await client.completePairing(s.claimToken);
      if ((result as Record<string, Object>).status === 'pending') {
        s.status = 'Approval is still pending.';
      } else {
        s.approved = true; s.claimToken = '';
        s.status = 'Phone approved.';
      }
    } catch (error) { s.status = errorText(error as Error); }
    finally { s.busy = false; this.emit(); }
  }

  async refresh(): Promise<void> {
    const s = this.state;
    const client = this.client;
    if (!client || !s.approved || s.busy) return;
    s.busy = true; this.emit();
    try {
      const page = await client.conversations() as Record<string, Object>;
      s.conversations = (page.conversations as Conversation[]) ?? [];
      if (s.selectedId) await this.loadHistory(false);
      s.status = s.pending ? 'Submission unresolved. Check/retry pending first.' : 'Up to date.';
    } catch (error) { s.status = errorText(error as Error); }
    finally { s.busy = false; this.emit(); }
  }

  async select(conversation: Conversation): Promise<void> {
    const s = this.state;
    if (s.busy || s.pending || s.draft.length > 0) return;
    s.selectedId = conversation.id;
    s.selectedName = conversation.name;
    s.history = []; s.cursor = '';
    this.stopStream();
    if (this.client) {
      await this.draftQueue;
      s.draft = await this.client.getDraft(conversation.id);
      s.history = await this.client.getCachedMessages(conversation.id);
    }
    await this.refresh();
  }

  private async loadHistory(older: boolean): Promise<void> {
    const s = this.state;
    const client = this.client;
    if (!client || !s.selectedId) return;
    const page = await client.messages(s.selectedId, older && s.cursor ? { cursor: s.cursor } : {});
    const incoming = page.messages ?? [];
    s.history = mergeMessages(s.history, incoming);
    s.cursor = page.cursor ?? '';
  }

  async loadOlder(): Promise<void> {
    const s = this.state;
    if (s.busy || !s.selectedId || !s.cursor) return;
    s.busy = true; this.emit();
    try { await this.loadHistory(true); s.status = 'Earlier messages loaded.'; }
    catch (error) { s.status = errorText(error as Error); }
    finally { s.busy = false; this.emit(); }
  }

  async send(): Promise<void> {
    const s = this.state;
    const client = this.client;
    if (!client || s.busy || !s.selectedId || !s.approved) return;
    if (s.pending || !s.draft.trim()) return;
    s.busy = true; this.emit();
    try {
      const target = await client.target(s.selectedId);
      if (target.conversationId !== s.selectedId || !target.sessionId) throw new Error('The host returned an invalid target.');
      const requestId = this.deps?.requestId?.();
      if (!requestId) throw new Error('The native request ID generator is unavailable.');
      const receipt = await this.queue.send(client, {
        conversationId: s.selectedId, sessionId: target.sessionId,
        requestId: requestId, text: s.draft,
      });
      await this.updateReceipt(receipt);
    } catch (error) {
      s.pending = this.queue.pending !== undefined;
      s.status = s.pending ? 'Submission uncertain. Check/retry before sending again.' : errorText(error as Error);
    } finally { s.busy = false; this.emit(); }
  }

  async retryPending(): Promise<void> {
    const s = this.state;
    const client = this.client;
    if (!client || s.busy || !s.pending) return;
    s.busy = true; this.emit();
    try { await this.updateReceipt(await this.queue.retry(client)); }
    catch (error) { s.status = errorText(error as Error); }
    finally { s.pending = this.queue.pending !== undefined; s.busy = false; this.emit(); }
  }

  private async updateReceipt(receipt: string): Promise<void> {
    const s = this.state;
    s.pending = this.queue.pending !== undefined;
    if (receipt === 'accepted') {
      await this.draftQueue;
      if (this.client) await this.client.setDraft(s.selectedId, '');
      s.draft = ''; s.status = 'Message accepted.';
    }
    else if (receipt === 'rejected') s.status = 'Message rejected. Draft kept.';
    else s.status = 'Submission unresolved. Draft kept.';
  }

  async cancel(): Promise<void> {
    const s = this.state;
    const client = this.client;
    if (!client || s.busy || !s.selectedId || s.pending) return;
    s.busy = true; this.emit();
    try { await client.cancel(s.selectedId); s.status = 'Cancellation requested.'; }
    catch (error) { s.status = errorText(error as Error); }
    finally { s.busy = false; this.emit(); }
  }

  startStream(): void {
    const s = this.state;
    const client = this.client;
    if (!client || !s.selectedId || !s.approved) return;
    if (!this.deps?.connectSocket) { s.status = 'Live stream is unavailable for this transport. Refresh history to see replies.'; this.emit(); return; }
    this.stopStream();
    this.socket = client.connect({
      conversationId: s.selectedId,
      onEvent: (event: MobileEvent) => {
        s.history = applyConversationEvent(s.history, event);
        this.emit();
      },
      onStatus: (status: string) => { s.status = 'Stream: ' + status; this.emit(); },
    });
  }

  stopStream(): void { this.socket?.close(); this.socket = undefined; }

  disconnect(): void {
    const s = this.state;
    if (s.busy || s.pending || s.draft.length > 0) return;
    this.stopStream();
    this.client?.dispose();
    this.client = undefined;
    Object.assign(s, initialState());
    this.emit();
  }

}
