import type { ScenarioState } from './knowledge';
import type { ChatAttachment } from './contracts';

export interface FunctionTool {
  type: 'function';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  strict: false;
}

/** Created only by the server; never deserialized from a chat request. */
export interface AiToolRuntime {
  tools: FunctionTool[];
  context: string;
  instructions?: string;
  requiredTool?: string;
  scenarioState?: ScenarioState;
  internalNotes?: string[];
  execute(name: string, args: unknown, signal: AbortSignal): Promise<unknown>;
  beforeReply?(signal: AbortSignal): Promise<void>;
  reviewReply?(text:string):{toolName:string;instruction:string}|undefined;
  finalReply?: { text: string; action?: 'REPLY' | 'HANDOFF'; reason?: string; attachments?: ChatAttachment[] };
}
