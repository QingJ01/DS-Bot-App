/** Pure protocol helpers, ported from packages/mobile-sdk/index.js. No kit dependencies. */
import { Message, MobileEvent } from './Types';
import url from '@ohos.url';

export class MobileError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number = 0) {
    super(message);
    this.name = 'MobileError';
    this.code = code;
    this.status = status;
  }
}

function timestamp(value: number | string | undefined): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return Date.parse(value);
  return NaN;
}

export function validateServerUrl(value: string, allowInsecure: boolean = false): string {
  let parsed: url.URL;
  try {
    parsed = new url.URL(value);
  } catch {
    throw new MobileError('invalid_url', 'Enter a complete HTTPS server address.');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(allowInsecure && parsed.protocol === 'http:' && loopback)) {
    throw new MobileError('insecure_url', 'HTTPS is required. Development HTTP is limited to localhost.');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash ||
      !['/', '/mobile/v1', '/mobile/v1/'].includes(parsed.pathname)) {
    throw new MobileError('invalid_url', 'Use a server origin without credentials, query parameters, or a custom path.');
  }
  return parsed.origin;
}

export function validateTlsPin(value: Object): string {
  if (typeof value !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(value as string)) {
    throw new MobileError('invalid_tls_pin', 'This pairing code has an invalid computer identity.');
  }
  return value as string;
}

export function requireString(value: Object, name: string): string {
  if (typeof value !== 'string' || !(value as string).trim()) {
    throw new MobileError('invalid_input', name + ' is required.');
  }
  return value as string;
}

export function validSession(session: Object | null): Object {
  if (!session) throw new MobileError('invalid_session', 'The server returned an invalid device session.');
  const s = session as Record<string, Object>;
  if (!Number.isFinite(timestamp(s.expiresAt as number | string))) {
    throw new MobileError('invalid_session', 'The server returned an invalid device session.');
  }
  for (const key of ['accessToken', 'refreshToken', 'deviceId', 'serverId']) {
    if (typeof s[key] !== 'string' || !(s[key] as string).length) {
      throw new MobileError('invalid_session', 'The server returned an invalid device session.');
    }
  }
  return session;
}

/** Deduplicate by stable message id, preserving immutable messages from previous pages. */
export function mergeMessages(existing: Message[], incoming: Message[]): Message[] {
  const merged = new Map<string, Message>();
  for (const message of [...existing, ...incoming]) {
    if (!message || typeof message.id !== 'string') continue;
    const previous = merged.get(message.id);
    const previousVersion = previous?.updatedSeq ?? previous?.seq;
    const incomingVersion = message.updatedSeq ?? message.seq;
    const stale = previous !== undefined && Number.isFinite(previousVersion) && Number.isFinite(incomingVersion) && (incomingVersion as number) < (previousVersion as number);
    const value: Message = stale ? { ...message, ...previous } as Message : { ...previous, ...message } as Message;
    if (previous?.tool && message.tool) {
      value.tool = stale ? { ...message.tool, ...previous.tool } : { ...previous.tool, ...message.tool };
      if (value.tool.name === 'Tool') {
        const known = [previous.tool, message.tool].find((tool) => tool.name !== 'Tool');
        if (known) { value.tool.name = known.name; value.text = known.name; }
      }
      if (Number.isFinite(previous.seq) && Number.isFinite(message.seq)) {
        const first = previous.seq <= message.seq ? previous : message;
        value.seq = first.seq;
        value.createdAt = first.createdAt;
      }
    }
    merged.set(message.id, value);
  }
  return [...merged.values()].sort((a, b) => {
    if (Boolean(a.pending) !== Boolean(b.pending)) return a.pending ? 1 : -1;
    if (a.sessionId === b.sessionId && Number.isFinite(a.seq) && Number.isFinite(b.seq)) return a.seq - b.seq;
    const difference = timestamp(a.createdAt) - timestamp(b.createdAt);
    return Number.isFinite(difference) ? difference : 0;
  });
}

/** Merge reset pages and replace cumulative stream attempts with final messages. */
export function applyConversationEvent(messages: Message[], event: MobileEvent): Message[] {
  if (event.type === 'reset') {
    return mergeMessages(messages.filter((message) => !message.pending), event.messages ?? []);
  }
  if (event.type === 'delta' && event.attemptId && typeof event.text === 'string') {
    const id = 'stream:' + event.sessionId + ':' + event.attemptId;
    const previous = messages.find((message) => message.id === id);
    if (previous && Number.isFinite(event.index) && (event.index as number) < (previous.streamIndex as number)) return messages;
    return mergeMessages(messages, [{
      id: id, sessionId: event.sessionId ?? '', seq: Number.MAX_SAFE_INTEGER, role: 'assistant',
      text: event.text, createdAt: previous?.createdAt ?? Date.now(), pending: true,
      ...(typeof event.reasoning === 'string' ? { reasoning: event.reasoning } : previous?.reasoning ? { reasoning: previous.reasoning } : {}),
      attemptId: event.attemptId, streamIndex: event.index,
    } as Message]);
  }
  if (event.type === 'message' && event.message) {
    const remaining = messages.filter((message) => !(message.pending && event.replaceAttemptId && message.attemptId === event.replaceAttemptId));
    return mergeMessages(remaining, [event.message]);
  }
  if (event.type === 'status' && event.clearAttempt) {
    return messages.filter((message) => !(message.pending && message.attemptId === event.attemptId));
  }
  return messages;
}

export function errorText(error: Object): string {
  return error instanceof Error ? error.message : 'The request could not be completed.';
}

