export interface ChatAttachment {
  id: string;
  kind: 'image' | 'video';
  name: string;
  mimeType: string;
  size: number;
  url: string;
}
export interface ChatMessage {
  id: string;
  conversationId: string;
  sequence: number;
  clientMessageId: string;
  senderType: 'VISITOR' | 'STAFF' | 'BOT';
  senderUserId: number | null;
  senderName: string;
  body: string;
  attachments?: ChatAttachment[];
  createdAt: string;
}
export type PublicConversation = Omit<ConversationSummary, 'assignedUserId' | 'stateVersion' | 'handoffReason'>;
export interface WidgetSnapshot extends Omit<ConversationSnapshot, 'conversation'> { conversation: PublicConversation; }
export type InboxView = 'all' | 'waiting' | 'accepted' | 'mine' | 'bot' | 'closed';
export interface InternalNote {
  id: string; conversationId: string; authorUserId: number | null; authorName: string;
  clientNoteId: string; body: string; createdAt: string;
}
export interface NotesSnapshot { notes: InternalNote[]; hasMore: boolean; }
export type ConversationState = Pick<ConversationSummary, 'status' | 'mode' | 'assignedUserId' | 'assignedName'>;
export type StatusHistoryAction = 'CLAIM' | 'TAKEOVER' | 'RELEASE' | 'RETURN_TO_BOT' | 'CLOSE' | 'REQUEST_HANDOFF' | 'AI_HANDOFF' | 'AI_UNAVAILABLE' | 'VISITOR_CLOSE' | 'TRIAL_CLOSE';
export interface StatusHistoryContext {
  action: StatusHistoryAction;
  actorType: 'STAFF' | 'VISITOR' | 'BOT' | 'SYSTEM';
  actorUserId?: number;
  actorName: string;
  reason?: string;
}
export interface StatusHistoryEntry {
  id: string;
  conversationId: string;
  action: StatusHistoryAction;
  actorType: StatusHistoryContext['actorType'];
  actorUserId: number | null;
  actorName: string;
  previousState: ConversationState;
  nextState: ConversationState;
  stateVersion: number;
  reason: string | null;
  createdAt: string;
}
export interface StatusHistorySnapshot { entries: StatusHistoryEntry[]; hasMore: boolean; }
export interface ConversationSummary {
  id: string;
  visitorName: string;
  status: 'OPEN' | 'CLOSED';
  mode: 'BOT' | 'WAITING_HUMAN' | 'HUMAN';
  lastSequence: number;
  lastPreview: string;
  lastMessageAt: string | null;
  createdAt: string;
  revision: number;
  stateVersion: number;
  assignedUserId: number | null;
  assignedName: string | null;
  waitingSince: string | null;
  handoffReason: string | null;
  closedAt: string | null;
  botPending: boolean;
  trialId:string|null;
  requestedOutsideHours:boolean;
  nextShiftAt:string|null;
  handoffNotice:string|null;
}
export interface ConversationSnapshot {
  conversation: ConversationSummary;
  messages: ChatMessage[];
  hasMore: boolean;
  cursor: string;
}
export interface InboxSnapshot {
  conversations: ConversationSummary[];
  total: number;
  page: number;
  pageSize: number;
  cursor: string;
  nextCursor: string | null;
  counts: Record<InboxView, number>;
}
export interface MessageCreatedEvent {
  conversation: ConversationSummary;
  message: ChatMessage;
}
export interface SendMessageResult { message: ChatMessage; replayed: boolean; conversation?: PublicConversation; }
export interface WidgetSession {
  token: string;
  conversationId: string;
  expiresAt: string;
}
export interface PendingMessage {
  clientMessageId: string;
  body: string;
  createdAt: string;
  status: 'sending' | 'failed';
}
