import { ClearableFieldComponent } from '../../../ui/clearable-field.component';
import { SendIconComponent } from '../../../ui/send-icon.component';
import { ChatMarkdownPipe } from '../../../ui/chat-markdown.pipe';
import { ChatMediaComponent } from '../../../ui/chat-media.component';
import { Component, ElementRef, OnDestroy, OnInit, ViewChild, computed, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { connectEventStream, mergeMessages, persistPending, readPending, type ConnectionStatus } from '../../../backend/client/chat-client';
import type { ChatMessage, PublicConversation, WidgetSnapshot, PendingMessage, SendMessageResult, WidgetSession } from '../../../backend/src/modules/conversations/contracts';
import { DEFAULT_CHATBOT_SETTINGS, type ChatbotSettings } from '../../../backend/src/modules/chatbot-settings/contracts';

class ChatRequestError extends Error { constructor(public status: number, message: string) { super(message); } }

@Component({ selector:'app-root', standalone:true, imports: [ClearableFieldComponent,SendIconComponent,ChatMarkdownPipe,ChatMediaComponent,FormsModule], templateUrl:'./app.html' })
export class App implements OnInit, OnDestroy {
  readonly trialMode=new URLSearchParams(window.location.search).has('trial');
  readonly trialId=new URLSearchParams(window.location.search).get('trial')||'';
  readonly trialUnavailable=signal(false);
  private get sessionKey(){return this.trialMode?'chat_widget_trial:'+this.trialId:'chat_widget_v1';}
  private get widgetApiPrefix(){return this.trialMode?'/api/trials/'+encodeURIComponent(this.trialId)+'/widget':'/api/widget';}
  @ViewChild('timeline') timeline?: ElementRef<HTMLElement>;
  readonly messages = signal<ChatMessage[]>([]); readonly pending = signal<PendingMessage[]>([]);
  readonly session = signal<WidgetSession | null>(null); readonly initializing = signal(true); readonly sending = signal(false);
  readonly connection = signal<ConnectionStatus>('connecting'); readonly error = signal(''); readonly expired = signal(false);
  readonly hasMore = signal(false); readonly loadingHistory = signal(false); readonly storageWarning = signal(false);
  readonly conversation = signal<PublicConversation | null>(null);
  readonly chatbotSettings = signal<ChatbotSettings>(structuredClone(DEFAULT_CHATBOT_SETTINGS));
  readonly closed = computed(()=>this.conversation()?.status === 'CLOSED');
  draft = ''; private stopStream?: () => void; private destroyed = false;
  private get pendingKey() { return `chat_pending:visitor:${this.session()?.conversationId}`; }
  ngOnInit() { void this.initialize(); }
  ngOnDestroy() { this.destroyed = true; this.stopStream?.(); }
  private async api<T>(method: string, path: string, body?: unknown): Promise<T> {
    const controller = new AbortController(), timer = setTimeout(()=>controller.abort(),12000);
    try {
      const response = await fetch(this.widgetApiPrefix + path, { method, headers: { 'Content-Type':'application/json', 'X-Requested-With':'chat', ...(this.session() ? {Authorization:`Bearer ${this.session()!.token}`} : {}) }, ...(body !== undefined ? {body:JSON.stringify(body)} : {}), signal:controller.signal, cache:'no-store' });
      const data = await response.json();
      if (!response.ok) throw new ChatRequestError(response.status,data.message || 'Không thể xử lý yêu cầu');
      return data as T;
    } catch (error) {
      if (error instanceof ChatRequestError) throw error;
      throw new Error('Không kết nối được máy chủ, vui lòng thử lại');
    } finally { clearTimeout(timer); }
  }
  async initialize() {
    this.stopStream?.(); this.initializing.set(true); this.error.set('');
    try {
      await this.loadSettings();
      if (!this.session()) {
        let stored: unknown;
        try { stored = JSON.parse(localStorage.getItem(this.sessionKey) || 'null'); } catch { this.storageWarning.set(true); }
        const candidate = stored as Partial<WidgetSession> | null;
        if (candidate && typeof candidate.token === 'string' && /^[a-f0-9]{96}$/.test(candidate.token) && typeof candidate.conversationId === 'string' && typeof candidate.expiresAt === 'string') this.session.set(candidate as WidgetSession);
        else {
          this.session.set(await this.api<WidgetSession>('POST','/sessions',{}));
          try { localStorage.setItem(this.sessionKey,JSON.stringify(this.session())); } catch { this.storageWarning.set(true); }
        }
      }
      this.pending.set(readPending(this.pendingKey));
      const snapshot = await this.api<WidgetSnapshot>('GET','/conversation');
      if (this.destroyed) return;
      this.messages.set(snapshot.messages); this.hasMore.set(snapshot.hasMore); this.reconcilePending(); this.expired.set(false); if(snapshot.messages.length || this.pending().length)this.scrollBottom();
      this.updateConversation(snapshot.conversation);
      this.stopStream = connectEventStream({ url:this.widgetApiPrefix+'/events', cursor:snapshot.cursor,
        headers:()=>({Authorization:`Bearer ${this.session()!.token}`}), onStatus:state=>this.connection.set(state),
        onUnauthorized:async()=>{ this.expired.set(true); this.error.set('Phiên chat đã hết hạn, bạn có thể bắt đầu hội thoại mới'); return false; },
        onFatal:()=>this.error.set('Không thể đồng bộ hội thoại, vui lòng thử kết nối lại'),
        onEvent:event=>{
          if(event.event==='trial.closed'){this.trialUnavailable.set(true);this.expired.set(true);this.error.set('Phiên chạy thử đã đóng, đường dẫn này không còn sử dụng được');this.stopStream?.();return;}
          if(event.event === 'conversation.updated') {
            this.updateConversation((JSON.parse(event.data) as {conversation:PublicConversation}).conversation);return;
          }
          if (event.event !== 'message.created') return;
          const payload = JSON.parse(event.data) as {conversation:PublicConversation;message:ChatMessage};
          if (payload.message.conversationId !== this.session()!.conversationId) return;
          this.updateConversation(payload.conversation);
          const nearBottom = this.nearBottom();
          this.messages.update(items=>mergeMessages(items,[payload.message])); this.acknowledge(payload.message);
          if (nearBottom || payload.message.senderType === 'VISITOR') this.scrollBottom();
        },
      });
    } catch (error) {
      this.connection.set('closed'); this.error.set(error instanceof Error ? error.message : 'Không kết nối được hệ thống');
      if (error instanceof ChatRequestError && error.status === 401) this.expired.set(true);
      if(this.trialMode && error instanceof ChatRequestError && error.status===410){this.trialUnavailable.set(true);this.stopStream?.();}
    } finally { this.initializing.set(false); }
  }
  private async loadSettings(){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
    try{
      const path=this.trialMode?'/api/trials/'+encodeURIComponent(this.trialId)+'/settings':'/api/chatbot/settings';
      const response=await fetch(path,{signal:controller.signal,cache:'no-store'});
      if(!response.ok){if(this.trialMode){const data=await response.json();this.trialUnavailable.set(true);throw new ChatRequestError(response.status,data.message||'Phiên chạy thử không còn sử dụng được');}return;}
      const data=await response.json() as {settings?:ChatbotSettings};
      if(data.settings&&!this.destroyed)this.chatbotSettings.set(data.settings);
    }catch(error){if(this.trialMode){this.trialUnavailable.set(true);throw error;}}
    finally{clearTimeout(timer);}
  }
  async chooseQuestion(question:string){
    if(this.initializing() || this.sending() || this.expired() || this.trialUnavailable() || this.closed())return;
    this.draft=question;await this.send();
  }
  async newConversation() {
    if(this.trialUnavailable() || this.sending() || this.initializing())return;
    if (!window.confirm('Bắt đầu hội thoại mới? Hội thoại hiện tại sẽ không còn mở trên trình duyệt này.')) return;
    this.stopStream?.();
    try { localStorage.removeItem(this.sessionKey); localStorage.removeItem(this.pendingKey); } catch {}
    this.session.set(null); this.conversation.set(null);this.draft='';this.messages.set([]); this.pending.set([]); this.expired.set(false);
    await this.initialize();
  }
  async send() {
    const body = this.draft.trim();
    if (!body || body.length > 4000 || this.initializing() || this.sending() || this.expired() || this.trialUnavailable() || this.closed() || !this.session()) return;
    if (this.pending().length >= 20) { this.error.set('Bạn có nhiều tin chưa gửi, vui lòng gửi lại hoặc xóa bớt tin trước'); return; }
    const pending: PendingMessage = {clientMessageId:crypto.randomUUID(),body,createdAt:new Date().toISOString(),status:'sending'};
    this.draft = ''; this.pending.update(items=>[...items,pending]); this.savePending(); this.scrollBottom();
    await this.transmit(pending);
  }
  async retry(message: PendingMessage) { if (!this.sending() && !this.expired() && !this.closed()) await this.transmit(message); }
  discard(id: string) { this.pending.update(items=>items.filter(item=>item.clientMessageId !== id)); this.savePending(); }
  private async transmit(message: PendingMessage) {
    this.sending.set(true); this.error.set('');
    this.pending.update(items=>items.map(item=>item.clientMessageId === message.clientMessageId ? {...item,status:'sending'} : item)); this.savePending();
    try {
      const result = await this.api<SendMessageResult>('POST','/messages',{clientMessageId:message.clientMessageId,body:message.body});
      if(result.conversation)this.updateConversation(result.conversation);
      this.messages.update(items=>mergeMessages(items,[result.message])); this.acknowledge(result.message); this.scrollBottom();
    } catch (error) {
      if (!this.pending().some(item=>item.clientMessageId === message.clientMessageId)) return;
      this.pending.update(items=>items.map(item=>item.clientMessageId === message.clientMessageId ? {...item,status:'failed'} : item)); this.savePending();
      this.error.set(error instanceof Error ? error.message : 'Chưa gửi được tin nhắn');
      if (error instanceof ChatRequestError && error.status === 401) this.expired.set(true);
      if(this.trialMode && error instanceof ChatRequestError && error.status===410){this.trialUnavailable.set(true);this.stopStream?.();}
    } finally { this.sending.set(false); }
  }
  private acknowledge(message: ChatMessage) {
    if (message.senderType === 'VISITOR') { this.pending.update(items=>items.filter(item=>item.clientMessageId !== message.clientMessageId)); this.savePending(); }
  }
  private reconcilePending() { for (const message of this.messages()) this.acknowledge(message); }
  private savePending() { persistPending(this.pendingKey,this.pending()); }
  private nearBottom() { const node = this.timeline?.nativeElement; return !node || node.scrollHeight - node.scrollTop - node.clientHeight < 100; }
  private scrollBottom() { requestAnimationFrame(()=>{const node=this.timeline?.nativeElement;if(node)node.scrollTop=node.scrollHeight;}); }
  keydown(event: KeyboardEvent) { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void this.send(); } }
  async loadOlder() {
    if (this.loadingHistory() || !this.messages().length) return;
    this.loadingHistory.set(true); const node = this.timeline?.nativeElement, height = node?.scrollHeight || 0;
    try {
      const history = await this.api<WidgetSnapshot>('GET',`/conversation?before=${this.messages()[0]!.sequence}`);
      this.updateConversation(history.conversation);
      this.messages.update(items=>mergeMessages(history.messages,items)); this.hasMore.set(history.hasMore); this.reconcilePending();
      requestAnimationFrame(()=>{if(node)node.scrollTop += node.scrollHeight - height;});
    } catch (error) { this.error.set(error instanceof Error ? error.message : 'Không tải được lịch sử'); }
    finally { this.loadingHistory.set(false); }
  }
  private updateConversation(c: PublicConversation) {
    if(c.id !== this.session()?.conversationId)return;
    if(!this.conversation() || c.revision >= this.conversation()!.revision)this.conversation.set(c);
  }
}
