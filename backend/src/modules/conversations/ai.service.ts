import { env } from '../../config/env';
import { AppError } from '../../lib/errors';
import type { AiToolRuntime } from './ai-tools';
import { systemInstructions } from './knowledge';
import { createReferenceTools } from './chat-tools';

export interface AiMessage { role: 'user' | 'assistant'; content: string; }
export interface AiResponse { provider: 'openai'; action: 'REPLY' | 'HANDOFF'; text: string; handoffReason?: string;
  attachments?: import('./contracts').ChatAttachment[]; }
export type AiResponder = (message: string, history?: AiMessage[], tools?: AiToolRuntime) => Promise<AiResponse>;

export class AiError extends AppError {
  constructor(status: number, message: string, public retryable = true, public retryAfterMs = 0,
    public providerStatus?: number, public requestId?: string) {
    super(status, message);
  }
}

const responseSchemaError = () => new AiError(502, 'AI chưa trả về nội dung hợp lệ, vui lòng thử lại');

// The API key stays on the server. Each request carries its own bounded conversation history.
export const aiRespond: AiResponder = async (message, history = [], tools) => {
  const provider = 'openai';
  if (message.trim().toLowerCase() === 'nv') {
    return { provider, action: 'HANDOFF', text: 'Mình đã chuyển yêu cầu đến nhân viên. Bạn vui lòng chờ một chút nhé.' };
  }
  tools ??= createReferenceTools(message, history);
  const toolReply=():AiResponse|undefined=>tools?.finalReply ? {provider,action:tools.finalReply.action||'REPLY',
    text:Array.from(tools.finalReply.text).slice(0,4000).join(''),
    ...(tools.finalReply.attachments?{attachments:tools.finalReply.attachments}:{}),
    ...(tools.finalReply.reason?{handoffReason:tools.finalReply.reason}:{})}:undefined;
  const replay=toolReply();
  if(replay)return replay;
  const model = env.aiModel;
  const context = history.slice(-30);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.aiTimeoutMs);
  try {
    await tools?.beforeReply?.(controller.signal);
    const prepared=toolReply();
    if(prepared)return prepared;
    if (!env.aiApiKey || !env.aiModel) {
      throw new AiError(503, 'Chưa cấu hình API_KEY và AI_MODEL cho AI', false);
    }
    // Catalog, scenario tools and reference documents share one version throughout this turn.
    const instructions = tools.instructions || systemInstructions();
    let input:unknown[]=[...context,...(tools?[{role:'developer',content:tools.context}]:[]),{role:'user',content:message}];
    let previousResponseId:string|undefined;
    let correctionTool:string|undefined;
    let toolCalls=0;
    for(let round=0;round<12;round++){
    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.aiApiKey}` },
      body: JSON.stringify({
        model,
        input,
        ...(previousResponseId?{previous_response_id:previousResponseId}:{}),
        ...(tools?{tools:tools.tools,parallel_tool_calls:false}:{}),
        ...(correctionTool||tools.requiredTool?{tool_choice:{type:'function',name:correctionTool||tools.requiredTool}}:{}),
        instructions,
        store: true,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const retryAfter = response.headers.get('retry-after');
      const seconds = Number(retryAfter);
      const retryAfterMs = retryAfter
        ? Math.max(0, Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now())
        : 0;
      // Never forward upstream bodies: they can contain request details and credentials.
      await response.body?.cancel();
      throw new AiError(502, 'Không thể kết nối AI, vui lòng thử lại sau',
        [408, 409, 429].includes(response.status) || response.status >= 500,
        Number.isFinite(retryAfterMs) ? retryAfterMs : 0,
        response.status, response.headers.get('x-request-id') || undefined);
    }
    const data: unknown = await response.json().catch(() => { throw responseSchemaError(); });
    if (!data || typeof data !== 'object') throw responseSchemaError();
    const result = data as { id?: string; status?: string; output?: unknown; error?: unknown;
      incomplete_details?: { reason?: string }; usage?: { input_tokens?: number; output_tokens?: number;
        input_tokens_details?: { cached_tokens?: number }; output_tokens_details?: { reasoning_tokens?: number } } };
    if (result.usage) console.info('AI token usage', { provider, responseId: result.id, model,
      inputTokens: result.usage.input_tokens, outputTokens: result.usage.output_tokens,
      cachedInputTokens: result.usage.input_tokens_details?.cached_tokens,
      reasoningTokens: result.usage.output_tokens_details?.reasoning_tokens,
      historyMessages: context.length });
    if (result.status === 'incomplete' && ['max_output_tokens', 'content_filter', 'max_messages'].includes(result.incomplete_details?.reason || '')) {
      // Repeating the identical capped request would spend tokens without fixing the cause.
      throw new AiError(502, 'AI chưa hoàn tất câu trả lời trong giới hạn xử lý', false);
    }
    if (result.status !== 'completed' || result.error || !Array.isArray(result.output)) throw responseSchemaError();
    const calls=result.output.filter(item=>item?.type==='function_call');
    if(calls.length){
      correctionTool=undefined;
      if(!tools||!result.id||toolCalls+calls.length>16||round===11)throw new AiError(502,'AI đã vượt giới hạn gọi công cụ; cần nhân viên hỗ trợ',false);
      const outputs:unknown[]=[];
      for(const call of calls){
        if(typeof call.call_id!=='string'||typeof call.name!=='string'||typeof call.arguments!=='string'||call.arguments.length>65536)throw responseSchemaError();
        let args:unknown;
        try{args=JSON.parse(call.arguments);}catch{
          outputs.push({type:'function_call_output',call_id:call.call_id,output:JSON.stringify({ok:false,code:'INVALID_ARGUMENTS'})});continue;
        }
        toolCalls++;
        const output=await tools.execute(call.name,args,controller.signal);
        const terminal=toolReply();
        if(terminal)return terminal;
        outputs.push({type:'function_call_output',call_id:call.call_id,output:JSON.stringify(output)});
      }
      // previous_response_id preserves reasoning and tool calls without reconstructing provider output.
      previousResponseId=result.id;input=outputs;continue;
    }
    if (tools.requiredTool) throw new AiError(502, 'AI chưa tải quy trình xử lý bắt buộc', false);
    const parts: string[] = [];
    for (const item of result.output) {
      if (item?.type !== 'message' || item.role !== 'assistant' || !Array.isArray(item.content)) continue;
      for (const part of item.content) {
        if (part?.type === 'output_text' && typeof part.text === 'string') parts.push(part.text);
        if (part?.type === 'refusal' && typeof part.refusal === 'string') parts.push(part.refusal);
      }
    }
    const text = parts.join('\n').trim();
    if (!text) throw responseSchemaError();
    const correction=tools.reviewReply?.(text);
    const reviewed=toolReply();
    if(reviewed)return reviewed;
    if(correction){
      if(!result.id||round===11||!tools.tools.some(tool=>tool.name===correction.toolName))
        throw new AiError(502,'AI chưa thực hiện đúng bước nghiệp vụ bắt buộc',false);
      correctionTool=correction.toolName;
      previousResponseId=result.id;
      input=[{role:'developer',content:correction.instruction}];
      continue;
    }
    // Match the message limit in PostgreSQL, including astral Unicode characters.
    return { provider, action: 'REPLY', text: Array.from(text).slice(0, 4000).join('') };
    }
    throw new AiError(502,'AI đã vượt giới hạn xử lý công cụ',false);
  } catch (error) {
    if (controller.signal.aborted) throw new AiError(504, 'AI phản hồi quá thời gian chờ, vui lòng thử lại');
    if (error instanceof AiError) throw error;
    throw new AiError(502, 'Không thể kết nối AI, vui lòng thử lại sau');
  } finally { clearTimeout(timer); }
};
