import { Conversation, Message, HistoryPage } from '../network/Types';
import { CancellationSignal } from '../network/Cancellation';
export interface HistoryReadOptions { cursor?: string; limit: number; signal?: CancellationSignal; }
export interface HistoryReader { messages(id: string, options: HistoryReadOptions): Promise<HistoryPage>; }
export interface ExportOptions { signal?: CancellationSignal; maxMessages?: number; maxBytes?: number; onProgress?: (count: number) => void; }
function check(signal?: CancellationSignal): void {
  if (signal?.aborted) throw new Error('The export was cancelled.');
}
function utf8Length(value: string): number {
  let bytes = 0;
  for (let i = 0; i < value.length; i++) {
    const unit = value.charCodeAt(i);
    if (unit < 128) bytes++;
    else if (unit < 2048) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < value.length &&
        value.charCodeAt(i + 1) >= 0xdc00 && value.charCodeAt(i + 1) <= 0xdfff) { bytes += 4; i++; }
    else bytes += 3;
  }
  return bytes;
}
/** Read every available saved part; stop on repeated cursors instead of producing an incomplete export. */
export async function collectHistory(reader: HistoryReader, id: string, options: ExportOptions = {}): Promise<Message[]> {
  const messages = new Map<string, Message>();
  const seen = new Set<string>();
  let cursor: string | undefined;
  let order: string[] = [];
  let bytes = 0;
  do {
    check(options.signal);
    const page = await reader.messages(id, { cursor: cursor, limit: 100, signal: options.signal });
    check(options.signal);
    const added: string[] = [];
    for (const message of page.messages) {
      if (message.pending) continue;
      const old = messages.get(message.id);
      if (old && (old.updatedSeq ?? old.seq) >= (message.updatedSeq ?? message.seq)) continue;
      // Explicit whitelist excludes arbitrary protocol fields and attachment access capabilities.
      const clean: Message = {
        id: message.id, sessionId: message.sessionId, seq: message.seq,
        role: message.role, text: message.text, createdAt: message.createdAt,
        reasoning: message.reasoning, interrupted: message.interrupted,
        turn: message.turn, step: message.step, updatedSeq: message.updatedSeq
      };
      if (message.tool) clean.tool = {
        callId: message.tool.callId, name: message.tool.name, state: message.tool.state,
        input: message.tool.input, output: message.tool.output, durationMs: message.tool.durationMs,
        isError: message.tool.isError, truncated: message.tool.truncated
      };
      if (message.attachments) clean.attachments = message.attachments.map(file => ({
        id: file.id, type: file.type, name: file.name, mediaType: file.mediaType, size: file.size
      }));
      bytes += utf8Length(JSON.stringify(clean)) - (old ? utf8Length(JSON.stringify(old)) : 0);
      if (!old) added.push(clean.id);
      messages.set(clean.id, clean);
      if (messages.size > (options.maxMessages ?? 50000) || bytes > (options.maxBytes ?? 33554432)) {
        throw new Error('This conversation is too large to export on the phone. Export it on the host.');
      }
    }
    order = added.concat(order);
    if (options.onProgress) options.onProgress(messages.size);
    cursor = page.cursor ?? undefined;
    if (cursor) {
      if (seen.has(cursor) || seen.size >= 5000) throw new Error('The host repeated a history cursor. Export stopped.');
      seen.add(cursor);
    }
  } while (cursor);
  const result: Message[] = [];
  for (const key of order) { const message = messages.get(key); if (message) result.push(message); }
  return result;
}
export function conversationExport(conversation: Conversation, messages: Message[], format: string, date: Date = new Date()): string {
  if (format === 'json') return JSON.stringify({
    version: 1, exportedAt: date.toISOString(),
    conversation: { id: conversation.id, kind: conversation.kind, name: conversation.name }, messages: messages
  }, null, 2);
  const blocks: string[] = [];
  for (const message of messages) {
    const author = typeof message.author === 'string' ? message.author :
      (message.role === 'user' ? 'You' : message.role === 'assistant' ? conversation.name : message.role);
    const timestamp = new Date(message.createdAt);
    let block = '## ' + author.replace(/[\r\n]/g, ' ');
    if (Number.isFinite(timestamp.getTime())) block += ' · ' + timestamp.toISOString();
    block += '\n\n';
    if (message.reasoning) block += '> Thought process\n\n' + message.reasoning + '\n\n';
    block += message.text;
    if (message.tool) block += '\n\nTool: ' + message.tool.name + ' (' + message.tool.state + ')\n\n' +
      (message.tool.input ?? '') + '\n\n' + (message.tool.output ?? '');
    if (message.attachments && message.attachments.length > 0) {
      block += '\n\nAttachments\n' + message.attachments.map(file => '- ' + file.name +
        (file.size === undefined ? '' : ' (' + file.size + ' bytes)')).join('\n');
    }
    if (message.interrupted) block += '\n\n[Stopped]';
    blocks.push(block);
  }
  return '# ' + conversation.name.replace(/[\r\n]/g, ' ') + '\n\nExported: ' + date.toISOString() + '\n\n' + blocks.join('\n\n---\n\n') + '\n';
}
