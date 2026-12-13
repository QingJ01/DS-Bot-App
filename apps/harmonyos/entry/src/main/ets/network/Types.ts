/** Protocol v1 data types, ported from packages/mobile-sdk/index.d.ts. */
export interface Session {
  accessToken: string;
  refreshToken: string;
  deviceId: string;
  serverId: string;
  expiresAt: number | string;
  serverUrl?: string;
  tlsPin?: string;
}

export interface Attachment {
  id?: string;
  type?: string;
  receiptId?: string;
  name: string;
  mediaType?: string;
  size?: number;
  sessionId?: string;
}

export interface ToolActivity {
  durationMs?: number;
  callId: string;
  name: string;
  state: string;
  input?: string;
  output?: string;
  view?: { title?: string; view: Object };
  isError?: boolean;
  truncated?: boolean;
}

export interface Message {
  groupReplyId?: string;
  id: string;
  sessionId: string;
  seq: number;
  role: string;
  text: string;
  createdAt: number | string;
  reasoning?: string;
  interrupted?: boolean;
  turn?: number;
  step?: number;
  requestId?: string;
  updatedSeq?: number;
  systemEvent?: { kind: string; name?: string };
  tool?: ToolActivity;
  attachments?: Attachment[];
  author?: string | Object;
  pending?: boolean;
  attemptId?: string;
  streamIndex?: number;
}

export interface Conversation {
  id: string;
  kind: string;
  name: string;
  role?: string;
  sessionId: string;
  parts?: Object[];
  model?: Object;
  waiting?: Object;
  pinned?: boolean;
  hidden?: boolean;
  admin?: string | null;
  mode?: string;
  notice?: string;
  createdAt?: number | string;
  updatedAt?: number | string;
}

export interface HistoryPage {
  messages: Message[];
  cursor: string | null;
  sessionId: string;
}

export interface ConversationPart {
  sessionId: string;
  number: number;
  current: boolean;
  cursor: string;
  startedAt?: number | string;
  endedAt?: number | string;
}

export interface PartsPage {
  conversationId: string;
  currentSessionId: string;
  parts: ConversationPart[];
}

export interface SearchPage {
  messages: Message[];
  cursor: string | null;
  scannedPages: number;
  complete: boolean;
}

export interface MessageContext extends HistoryPage {
  focusId?: string;
  focusSeq?: number;
}

export interface ServerInfo {
  protocolVersion: number;
  serverId: string;
  name?: string;
  capabilities?: Object;
}

export interface Pairing {
  claimToken: string;
  requestId?: string;
  status?: string;
}

export interface Target {
  conversationId: string;
  sessionId: string;
  revision?: string | number;
}

export interface Submission {
  conversationId: string;
  sessionId: string;
  requestId: string;
  text: string;
  attachments?: Attachment[];
}

export interface SubmissionReceipt {
  requestId: string;
  status: string;
  conversationId?: string;
  sessionId?: string;
}

export interface ApprovalRequest {
  id: string;
  conversationId: string;
  sessionId: string;
  toolName: string;
  callId?: string;
  reason?: string;
  createdAt: number;
}

export interface Device {
  id: string;
  name?: string;
  deviceName?: string;
}

export interface MobileEvent {
  type: string;
  conversationId?: string;
  sessionId?: string;
  attemptId?: string;
  replaceAttemptId?: string;
  text?: string;
  reasoning?: string;
  index?: number;
  clearAttempt?: boolean;
  message?: Message;
  messages?: Message[];
  eventSeq?: number;
  error?: { code: string; message: string };
}

export interface CredentialInfo {
  configured: boolean;
  source?: string;
  writable: boolean;
}

export interface PluginCatalog {
  writable: boolean;
  plugins: Object[];
  bundles: Object[];
}

export interface SkillCatalog {
  available: boolean;
  skills: Object[];
}

/** Team-state types ported from apps/mobile/src/types.ts. */
export interface Bot {
  id: string;
  name: string;
  role?: string;
  color?: string;
  instructions?: string;
  model?: string;
  sessionId?: string;
  waiting?: boolean;
  pinned?: boolean;
  hidden?: boolean;
  capabilities?: string[];
}

export interface Room {
  id: string;
  name: string;
  members: string[];
  admin?: string | null;
  notice?: string;
  mode?: string;
  named?: boolean;
  pinned?: boolean;
  hidden?: boolean;
}

export interface Model {
  ref: string;
  name: string;
  providerName?: string;
  input?: string[];
  provider?: string;
  contextWindow?: number;
}

export interface Question {
  id: string;
  question?: string;
  text?: string;
  header?: string;
  detail?: string;
  multiSelect?: boolean;
  options?: string[];
}

export interface TeamState {
  bots: Bot[];
  rooms: Room[];
  models: Model[];
  mainBotId?: string;
  questions?: Object;
  work?: Object;
  memory?: boolean;
  readOnly?: string | null;
  agents?: Object[];
  connectors?: Object[];
}

export function teamState(value: Object): TeamState {
  const v = value as Record<string, Object>;
  return {
    bots: Array.isArray(v.bots) ? v.bots as Bot[] : [],
    rooms: Array.isArray(v.rooms) ? v.rooms as Room[] : [],
    models: Array.isArray(v.models) ? v.models as Model[] : [],
    mainBotId: typeof v.mainBotId === 'string' ? v.mainBotId : undefined,
    questions: v.questions,
    work: v.work,
    memory: v.memory as boolean | undefined,
    readOnly: typeof v.readOnly === 'string' ? v.readOnly : null,
    agents: Array.isArray(v.agents) ? v.agents : undefined,
    connectors: Array.isArray(v.connectors) ? v.connectors : undefined,
  } as TeamState;
}
