import { Message } from '../network/Types';
export interface VoiceSubmission { requestId: string; sessionId: string; }
export interface VoiceActivity { heard: boolean; lastSound: number; }
export function voiceActivity(previous: VoiceActivity, duration: number, decibels?: number): VoiceActivity {
  if (decibels !== undefined && Number.isFinite(decibels) && decibels > -40 && duration > 250) {
    return { heard: true, lastSound: duration };
  }
  return previous;
}
export function endVoiceTurn(activity: VoiceActivity, duration: number): boolean {
  return duration >= 60000 || (activity.heard && duration >= 1000 && duration - activity.lastSound >= 1200);
}
export function voiceReply(messages: Message[], submission: VoiceSubmission): string | null {
  const sent = messages.find((message: Message) => message.requestId === submission.requestId &&
    message.sessionId === submission.sessionId && message.role === 'user');
  if (!sent) return null;
  const start = sent.seq;
  const sessionId = sent.sessionId;
  let cut = Infinity;
  for (const message of messages) {
    if (message.sessionId === sessionId && message.role === 'user' && message.seq > start) cut = Math.min(cut, message.seq);
  }
  const replies = messages.filter((message: Message) => message.sessionId === sessionId &&
    message.seq > start && message.seq < cut && message.role === 'assistant' &&
    !message.pending && !message.interrupted && message.text.trim().length > 0);
  return replies.length > 0 ? replies.map((message: Message) => message.text).join('\n\n') : null;
}
export function speechText(value: string): string {
  return value.replace(/```[\s\S]*?```/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[`#*_~>|]/g, '').trim();
}
