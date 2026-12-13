import { rcp } from '@kit.RemoteCommunicationKit';
import { util } from '@kit.ArkTS';

export interface ServerInfo {
  protocolVersion: number;
  serverId: string;
  name?: string;
}
export interface Pairing { claimToken: string; }
export interface Conversation { id: string; name: string; kind: string; }
export interface Message { id: string; role: string; text: string; }
export interface HistoryPage { messages: Message[]; cursor?: string; }
interface Session {
  accessToken: string;
  refreshToken: string;
  deviceId: string;
  serverId: string;
}
interface PairingResponse extends Session { status?: string; }
interface ConversationPage { conversations: Conversation[]; }
interface Target { conversationId: string; sessionId: string; }
interface Submission {
  requestId: string;
  conversationId: string;
  sessionId: string;
  text: string;
}
interface Receipt { requestId: string; status: string; }
class BridgeError extends Error {
  status: number;
  constructor(status: number, message: string = 'The mobile bridge request failed.') {
    super(message);
    this.status = status;
  }
}

export class MobileBridge {
  private origin: string;
  private expectedServerId: string;
  private verified: boolean = false;
  private credentials: Session | undefined = undefined;
  private pending: Submission | undefined = undefined;
  private disposed: boolean = false;
  private transport: rcp.Session;

  constructor(baseUrl: string, expectedServerId: string) {
    if (!/^https:\/\/(?:[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?|\[[0-9a-fA-F:]+\])(?::[0-9]{1,5})?\/?$/.test(baseUrl) || !expectedServerId.trim()) {
      throw new Error('A trusted HTTPS origin and server identity are required.');
    }
    this.origin = baseUrl.replace(/\/$/, '');
    this.expectedServerId = expectedServerId;
    this.transport = rcp.createSession({
      requestConfiguration: { transfer: { autoRedirect: false, timeout: { connectMs: 15000, transferMs: 45000 } } }
    });
  }

  private assertOpen(): void {
    if (this.disposed) { throw new Error('The connection is closed.'); }
  }

  private async request(path: string, method: string = 'GET', body: string | undefined = undefined,
    authenticated: boolean = true, retry: boolean = true): Promise<Object> {
    this.assertOpen();
    if (authenticated && (!this.verified || !this.credentials)) {
      throw new Error('Pair this phone first.');
    }
    const headers: rcp.RequestHeaders = { 'Accept': 'application/json' };
    if (body !== undefined) { headers['Content-Type'] = 'application/json'; }
    const credentials = this.credentials;
    if (authenticated && credentials) { headers['Authorization'] = `Bearer ${credentials.accessToken}`; }
    const request = new rcp.Request(`${this.origin}/mobile/v1${path}`, method, headers, body);
    request.configuration = { transfer: { autoRedirect: false } };
    const response = await this.transport.fetch(request);
    this.assertOpen();
    if (response.statusCode === 401 && authenticated && retry && credentials) {
      let refreshed: Session;
      try {
        refreshed = await this.request('/auth/refresh', 'POST',
          JSON.stringify({ refreshToken: credentials.refreshToken }), false) as Session;
      } catch (error) {
        if (this.disposed) { throw new Error('Pair this phone again.'); }
        if (error instanceof BridgeError && (error.status === 401 || error.status === 403)) {
          this.credentials = undefined;
          throw new BridgeError(error.status, 'Pair this phone again.');
        }
        throw new Error('The device session could not be refreshed. Try again.');
      }
      if (refreshed.serverId !== this.expectedServerId || refreshed.deviceId !== credentials.deviceId) {
        this.credentials = undefined;
        throw new Error('Pair this phone again.');
      }
      this.validateSession(refreshed);
      this.credentials = refreshed;
      return this.request(path, method, body, authenticated, false);
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new BridgeError(response.statusCode);
    }
    if (response.statusCode === 204) { return new Object(); }
    const result: Object | null = response.toJSON();
    if (!result) { throw new Error('The host returned invalid JSON.'); }
    return result;
  }

  private validateSession(value: Session): void {
    if (value.serverId !== this.expectedServerId || !value.accessToken || !value.refreshToken || !value.deviceId) {
      throw new Error('The device session does not match this server.');
    }
  }

  async info(): Promise<ServerInfo> {
    const info = await this.request('/info', 'GET', undefined, false) as ServerInfo;
    if (info.protocolVersion !== 1 || info.serverId !== this.expectedServerId) {
      throw new Error('The server identity or protocol does not match.');
    }
    this.verified = true;
    return info;
  }

  async pair(code: string, deviceName: string): Promise<Pairing> {
    if (!this.verified) { await this.info(); }
    const pairing = await this.request('/pairings', 'POST', JSON.stringify({ code, deviceName }), false) as Pairing;
    if (!pairing.claimToken) { throw new Error('The host returned an invalid pairing claim.'); }
    return pairing;
  }

  async completePairing(claimToken: string): Promise<boolean> {
    if (!this.verified) { await this.info(); }
    const result = await this.request('/pairings/complete', 'POST', JSON.stringify({ claimToken }), false) as PairingResponse;
    if (result.status === 'pending') { return false; }
    this.validateSession(result);
    this.credentials = result;
    return true;
  }

  async conversations(): Promise<Conversation[]> {
    const page = await this.request('/conversations') as ConversationPage;
    return page.conversations;
  }

  async messages(id: string, cursor?: string): Promise<HistoryPage> {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return await this.request(`/conversations/${encodeURIComponent(id)}/messages${query}`) as HistoryPage;
  }

  hasPending(): boolean { return this.pending !== undefined; }

  async send(conversationId: string, text: string): Promise<string> {
    this.assertOpen();
    if (this.pending) { throw new Error('Resolve the pending submission first.'); }
    if (!text.trim() || text.length > 100000) { throw new Error('Message text must contain 1 to 100000 characters.'); }
    const target = await this.request(`/conversations/${encodeURIComponent(conversationId)}/target`) as Target;
    if (target.conversationId !== conversationId || !target.sessionId) { throw new Error('The submission target is invalid.'); }
    this.pending = { requestId: util.generateRandomUUID(true), conversationId, sessionId: target.sessionId, text };
    return this.submitPending();
  }

  private accept(receipt: Receipt, submission: Submission): string {
    if (receipt.requestId !== submission.requestId ||
      (receipt.status !== 'accepted' && receipt.status !== 'rejected' && receipt.status !== 'unknown')) {
      throw new Error('The host returned an invalid receipt.');
    }
    if (receipt.status !== 'unknown') { this.pending = undefined; }
    return receipt.status;
  }

  private async submitPending(): Promise<string> {
    const submission = this.pending;
    if (!submission) { throw new Error('There is no pending submission.'); }
    try {
      const receipt = await this.request('/submissions', 'POST', JSON.stringify(submission)) as Receipt;
      return this.accept(receipt, submission);
    } catch (error) {
      if (error instanceof BridgeError && error.status >= 400 && error.status < 500 &&
        error.status !== 408 && error.status !== 429) {
        this.pending = undefined;
      }
      if (error instanceof Error) { throw error; }
      throw new Error('The submission could not be confirmed.');
    }
  }

  async retryPending(): Promise<string> {
    const submission = this.pending;
    if (!submission) { throw new Error('There is no pending submission.'); }
    try {
      const receipt = await this.request(`/submissions/${encodeURIComponent(submission.requestId)}`) as Receipt;
      return this.accept(receipt, submission);
    } catch (error) {
      if (error instanceof BridgeError && error.status === 404) { return this.submitPending(); }
      throw new Error('The submission could not be reconciled.');
    }
  }

  async cancel(id: string): Promise<void> {
    await this.request(`/conversations/${encodeURIComponent(id)}/cancel`, 'POST', '{}');
  }

  dispose(): void {
    this.disposed = true;
    this.credentials = undefined;
    this.pending = undefined;
    this.transport.close();
  }
}
