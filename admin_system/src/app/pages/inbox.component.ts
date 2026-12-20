import { ChatMediaComponent } from '../../../../ui/chat-media.component';
import { ClearableFieldComponent } from '../../../../ui/clearable-field.component';
import { SendIconComponent } from '../../../../ui/send-icon.component';
import { ChatMarkdownPipe } from '../../../../ui/chat-markdown.pipe';
import { NotificationService } from '../core/notification.service';
import { AfterViewInit, Component, ElementRef, OnDestroy, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { DatePipe, formatDate } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, Subscription } from 'rxjs';
import { ApiService, errorMessage } from '../core/api.service';
import { AuthStore } from '../core/auth.store';
import { AuthService } from '../services/auth.service';
import { connectEventStream, mergeMessages, persistPending, readPending, type ConnectionStatus } from '../../../../backend/client/chat-client';
import type { ChatMessage, ConversationSnapshot, ConversationState, ConversationSummary, InboxSnapshot, InboxView, InternalNote, NotesSnapshot, MessageCreatedEvent, PendingMessage, SendMessageResult, StatusHistoryAction, StatusHistoryEntry, StatusHistorySnapshot } from '../../../../backend/src/modules/conversations/contracts';

type InboxCategory=Exclude<InboxView,'mine'>;
type DetailsTab = 'notes' | 'status-history';
interface DetailsScrollPosition { anchorId: string | null; offset: number; top: number; atBottom: boolean; }

@Component({ standalone:true, imports: [ChatMediaComponent,ClearableFieldComponent,SendIconComponent,ChatMarkdownPipe,FormsModule,DatePipe], templateUrl:'./inbox.component.html', styleUrl:'./inbox.component.css' })
export class InboxComponent implements OnInit, AfterViewInit, OnDestroy {
  private notices=inject(NotificationService);private api = inject(ApiService); readonly store = inject(AuthStore); private auth = inject(AuthService);
  private router = inject(Router); private route = inject(ActivatedRoute);
  private readonly userId = this.store.user()!.id;
  @ViewChild('listViewport') private listViewport?: ElementRef<HTMLElement>;
  @ViewChild('listSentinel') private listSentinel?: ElementRef<HTMLElement>;
  private listObserver?: IntersectionObserver;
  private listGeneration = 0;
  private listInitialized = false;
  readonly nextListCursor = signal<string | null>(null);
  readonly loadingMore = signal(false); readonly moreError = signal('');
  @ViewChild('timeline') timeline?: ElementRef<HTMLElement>;
  @ViewChild('detailsViewport') private set detailsViewportRef(ref: ElementRef<HTMLElement> | undefined) {
    this.detailsViewport = ref?.nativeElement;
    this.readyDetailsViewport = undefined;
    this.restoreDetailsScroll();
  }
  private detailsViewport?: HTMLElement;
  private readyDetailsViewport?: HTMLElement;
  private detailsScrollFrame = 0;
  private readonly detailsScrollPositions = new Map<string, DetailsScrollPosition>();
  private detailsLoaded: Record<DetailsTab, boolean> = { notes: false, 'status-history': false };
  readonly conversations = signal<ConversationSummary[]>([]); readonly selected = signal<ConversationSummary | null>(null);
  readonly messages = signal<ChatMessage[]>([]); readonly pending = signal<PendingMessage[]>([]);
  readonly loading = signal(true); readonly loadingMessages = signal(false);
  readonly hasMore = signal(false); readonly loadingHistory = signal(false); readonly sending = signal(false); readonly error = signal('');
  readonly syncError = signal('');
  readonly counts = signal<Record<InboxView, number>>({ all:0, waiting:0, accepted:0, mine:0, bot:0, closed:0 });
  readonly inboxCategories:readonly {id:InboxCategory;label:string}[]=[
    {id:'all',label:'Tất cả'},
    {id:'waiting',label:'Chờ'},
    {id:'accepted',label:'Đã nhận'},
    {id:'bot',label:'Chatbot'},
    {id:'closed',label:'Đã đóng'},
  ];
  readonly workflowBusy = signal(false);
  readonly canReply = computed(() => { const c=this.selected(); return !!c && c.status === 'OPEN' && c.mode === 'HUMAN' && c.assignedUserId === this.userId; });
  readonly canAddNote = computed(() => this.selected()?.status === 'OPEN');
  readonly notesOpen = signal(false); readonly notes = signal<InternalNote[]>([]); readonly notesLoading = signal(false);
  readonly notesMore = signal(false); readonly noteSaving = signal(false); readonly noteError = signal('');
  readonly bookingSyncing=signal(false);
  readonly detailsTab = signal<DetailsTab>('notes');
  readonly statusHistory = signal<StatusHistoryEntry[]>([]); readonly statusHistoryLoading = signal(false);
  readonly statusHistoryMore = signal(false); readonly statusHistoryError = signal('');
  private statusHistoryRequest = 0;
  private readonly historyActionLabels: Record<StatusHistoryAction, string> = {
    CLAIM: 'Nhận hội thoại', TAKEOVER: 'Tiếp quản hội thoại', RELEASE: 'Trả về hàng đợi', RETURN_TO_BOT: 'Trả về chatbot',
    CLOSE: 'Kết thúc hội thoại', REQUEST_HANDOFF: 'Yêu cầu gặp nhân viên', AI_HANDOFF: 'Chatbot chuyển cho nhân viên',
    AI_UNAVAILABLE: 'Chuyển hàng đợi do lỗi AI', VISITOR_CLOSE: 'Khách kết thúc hội thoại', TRIAL_CLOSE: 'Kết thúc phiên chạy thử',
  };
  private notesMedia?: MediaQueryList;
  private notesManuallyClosed = false;
  private noteRequest = 0;
  private readonly notesPreferenceKey = `chat_notes_closed:staff:${this.userId}`;
  private readonly resizeNotes = () => {
    const open = !!this.notesMedia?.matches && !this.notesManuallyClosed;
    if(!open)this.rememberDetailsScroll();
    this.notesOpen.set(open);
    if(open)void this.loadDetails();
  };
  noteDraft = ''; private noteAttempt?: { id:string; body:string };
  view: InboxCategory = 'all';
  readonly connection = signal<ConnectionStatus>('connecting'); readonly mobileChat = signal(false);
  draft = ''; query = ''; activeQuery = ''; private destroyed = false; private selection = 0; private listRequest = 0;
  private stopStream?: () => void; private refreshTimer?: ReturnType<typeof setTimeout>;
  private routeSubscription?: Subscription;
  private routeRequest = 0;
  ngOnInit() {
    try { this.notesManuallyClosed = sessionStorage.getItem(this.notesPreferenceKey) === 'true'; } catch {}
    this.notesMedia = window.matchMedia('(min-width: 1200px)');
    this.notesMedia.addEventListener('change', this.resizeNotes);
    this.resizeNotes();
    this.readListParams(this.route.snapshot.queryParamMap);
    void this.initialize().finally(() => {
      if (!this.destroyed) this.routeSubscription = this.route.queryParamMap.subscribe(params => { void this.restoreView(params); });
    });
  }
  private readListParams(params: ParamMap) {
    this.query = this.activeQuery = (params.get('q') || '').slice(0,100);
    const view = params.get('view');
    this.view = view==='waiting'||view==='accepted'||view==='bot'||view==='closed' ? view : 'all';
  }
  private async restoreView(params: ParamMap) {
    const request = ++this.routeRequest;
    const previousQuery = this.activeQuery, previousView = this.view;
    this.readListParams(params);
    if(previousQuery !== this.activeQuery || previousView !== this.view)await this.loadList(true);
    if(request !== this.routeRequest || this.destroyed)return;
    const id = params.get('conversation');
    if(id && id !== this.selected()?.id)await this.openConversation(id, this.conversations().find(item => item.id === id), true);
    else if(!id && this.selected()){
      this.rememberDetailsScroll();this.readyDetailsViewport=undefined;
      ++this.selection; this.selected.set(null); this.messages.set([]); this.pending.set([]); this.draft = ''; this.mobileChat.set(false); this.loadingMessages.set(false);
    }
    const selected=this.selected();
    if(selected?.id === id){
      const listed=this.conversations().find(item=>item.id === id);
      this.upsertConversation(listed && listed.revision>selected.revision ? listed : selected);
    }
  }
  ngAfterViewInit() {
    if(this.listViewport && this.listSentinel){
      this.listObserver = new IntersectionObserver(entries => {
        if(entries.some(entry => entry.isIntersecting))this.loadMoreWhenNearEnd();
      }, {root:this.listViewport.nativeElement,rootMargin:'0px 0px 160px 0px'});
      this.listObserver.observe(this.listSentinel.nativeElement);
    }
  }
  ngOnDestroy() { this.rememberDetailsScroll();this.destroyed = true;cancelAnimationFrame(this.detailsScrollFrame); this.notesMedia?.removeEventListener('change',this.resizeNotes);this.listObserver?.disconnect(); this.routeSubscription?.unsubscribe(); this.stopStream?.(); clearTimeout(this.refreshTimer); }
  private pendingKey(id: string) { return `chat_pending:staff:${this.userId}:${id}`; }
  async initialize() {
    this.stopStream?.(); clearTimeout(this.refreshTimer); this.error.set(''); this.syncError.set(''); this.connection.set('connecting');
    try {
      const data = await this.loadList(true);
      if (!data || this.destroyed) { this.connection.set('closed'); return; }
      this.stopStream = connectEventStream({ url:'/api/conversations/events', cursor:data.cursor,
        headers:()=>({Authorization:`Bearer ${this.store.token || ''}`}),
        onStatus:status=>{
          this.connection.set(status);
          if (status === 'connected' && !this.destroyed) {
            clearTimeout(this.refreshTimer);
            this.refreshTimer = setTimeout(()=>{void this.loadList();},100);
          }
        },
        onFatal:()=>{this.syncError.set('Không thể đồng bộ inbox, hệ thống sẽ thử kết nối lại');this.scheduleListRetry();},
        onUnauthorized:async()=>{
          try { await firstValueFrom(this.auth.refresh()); return true; }
          catch (error) {
            if (error instanceof HttpErrorResponse && error.status === 401) { this.store.clear(); await this.router.navigateByUrl('/login'); return false; }
            return true;
          }
        },
        onEvent:event=>{
          if (event.event === 'status-history.created') {
            const { entry } = JSON.parse(event.data) as {entry:StatusHistoryEntry};
            if(entry.conversationId === this.selected()?.id)this.mergeStatusHistory([entry]);
            return;
          }
          if (event.event === 'note.created') {
            const { note } = JSON.parse(event.data) as {note:InternalNote};
            if(note.conversationId === this.selected()?.id)this.mergeNotes([note]);
            return;
          }
          if (event.event === 'conversation.updated') {
            this.upsertConversation((JSON.parse(event.data) as {conversation:ConversationSummary}).conversation);
            clearTimeout(this.refreshTimer); this.refreshTimer=setTimeout(()=>{void this.loadList();},300);
            return;
          }
          if (event.event !== 'message.created') return;
          const payload = JSON.parse(event.data) as MessageCreatedEvent;
          this.upsertConversation(payload.conversation);
          this.acknowledge(payload.message);
          if (this.selected()?.id === payload.message.conversationId) {
            const near = this.nearBottom();
            this.messages.update(items=>mergeMessages(items,[payload.message]));
            if (near || payload.message.senderUserId === this.store.user()?.id) this.scrollBottom();
          }
          clearTimeout(this.refreshTimer);
          this.refreshTimer = setTimeout(()=>{void this.loadList();},300);
        },
      });
      const id = this.route.snapshot.queryParamMap.get('conversation') || this.selected()?.id;
      const candidate = data.conversations.find(item=>item.id === id) || (!id ? data.conversations[0] : undefined);
      if(id)await this.openConversation(id,candidate,!!this.route.snapshot.queryParamMap.get('conversation'));
      else if(candidate){
        await this.openConversation(candidate.id,candidate,false);
        if(!this.destroyed)await this.router.navigate([], {relativeTo:this.route,queryParams:{conversation:candidate.id},queryParamsHandling:'merge',replaceUrl:true});
      }
    } catch (error) { this.error.set(errorMessage(error)); this.loading.set(false); }
  }
  private async loadList(reset = false) {
    const request = ++this.listRequest;
    if(reset){
      ++this.listGeneration; this.conversations.set([]);
      this.listInitialized = false;
      this.nextListCursor.set(null); this.loadingMore.set(false); this.moreError.set('');
      if(this.listViewport)this.listViewport.nativeElement.scrollTop = 0;
    }
    this.loading.set(true);
    try {
      const data = await this.api.get<InboxSnapshot>(`/conversations?q=${encodeURIComponent(this.activeQuery)}&view=${this.view}`);
      if(request !== this.listRequest || this.destroyed)return undefined;
      this.conversations.update(items => this.mergeConversations(items,data.conversations));
      this.counts.set(data.counts);
      if(!this.listInitialized){this.nextListCursor.set(data.nextCursor);this.listInitialized = true;}
      this.syncError.set('');
      return data;
    }catch(error){
      if(!this.destroyed && request === this.listRequest){this.syncError.set(errorMessage(error));this.scheduleListRetry();}
      return undefined;
    }finally{
      if(request === this.listRequest){this.loading.set(false);this.checkListAfterRender();}
    }
  }
  private scheduleListRetry(){
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(()=>{
      if(this.destroyed)return;
      if(this.connection() === 'closed' || this.connection() === 'connecting')void this.initialize();
      else void this.loadList();
    },3000);
  }
  private mergeConversations(current: ConversationSummary[], incoming: ConversationSummary[]){
    const unique = new Map(current.map(item => [item.id,item]));
    for(const item of incoming){const existing=unique.get(item.id);if(!existing || item.revision >= existing.revision)unique.set(item.id,item);}
    return [...unique.values()].filter(item=>this.matchesView(item)).sort((a,b)=>(b.lastMessageAt || '').localeCompare(a.lastMessageAt || '') || a.id.localeCompare(b.id));
  }
  private checkListAfterRender(){requestAnimationFrame(()=>{if(!this.destroyed)this.loadMoreWhenNearEnd();});}
  loadMoreWhenNearEnd(){
    const node=this.listViewport?.nativeElement;
    if(node && node.clientHeight > 0 && !this.moreError() && node.scrollHeight-node.scrollTop-node.clientHeight < 180)void this.loadMoreConversations();
  }
  async loadMoreConversations(){
    const before=this.nextListCursor(), generation=this.listGeneration;
    if(!before || this.loading() || this.loadingMore() || this.destroyed)return;
    this.loadingMore.set(true);this.moreError.set('');
    try{
      const data=await this.api.get<InboxSnapshot>(`/conversations?q=${encodeURIComponent(this.activeQuery)}&view=${this.view}&before=${encodeURIComponent(before)}`);
      if(generation !== this.listGeneration || this.destroyed)return;
      this.conversations.update(items=>this.mergeConversations(items,data.conversations));
      this.counts.set(data.counts);this.nextListCursor.set(data.nextCursor);
    }catch(error){if(generation === this.listGeneration && !this.destroyed)this.moreError.set(errorMessage(error));}
    finally{if(generation === this.listGeneration){this.loadingMore.set(false);this.checkListAfterRender();}}
  }
  search() { void this.router.navigate([], {relativeTo:this.route,queryParams:{q:this.query.trim() || null,page:null},queryParamsHandling:'merge'}); }
  filter(view: InboxCategory) {
    if(view===this.view)return;
    this.mobileChat.set(false);
    void this.router.navigate([], {relativeTo:this.route,queryParams:{view:view === 'all' ? null : view,conversation:null,page:null},queryParamsHandling:'merge'});
  }
  onCategoryKey(event: KeyboardEvent, current: InboxCategory) {
    const tabs=this.inboxCategories,index=tabs.findIndex(item=>item.id===current);let target:number;
    if(event.key==='ArrowRight')target=(index+1)%tabs.length;else if(event.key==='ArrowLeft')target=(index+tabs.length-1)%tabs.length;else if(event.key==='Home')target=0;else if(event.key==='End')target=tabs.length-1;else return;
    event.preventDefault();const next=tabs[target].id;this.filter(next);
    const button=document.getElementById('inbox-tab-'+next);button?.focus({preventScroll:true});button?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  private categoryForConversation(c:ConversationSummary):Exclude<InboxCategory,'all'> {
    return c.status==='CLOSED'?'closed':c.mode==='BOT'?'bot':c.mode==='WAITING_HUMAN'?'waiting':'accepted';
  }
  private matchesView(c: ConversationSummary) { return this.view==='all' || this.view===this.categoryForConversation(c); }
  private followConversationCategory(conversation:ConversationSummary){
    if(this.destroyed || this.matchesView(conversation) || this.route.snapshot.queryParamMap.get('conversation')!==conversation.id)return;
    const view=this.categoryForConversation(conversation),navigation=this.router.getCurrentNavigation();
    if(navigation && (navigation.extractedUrl.queryParams['conversation']!==conversation.id || navigation.extractedUrl.queryParams['view']===view))return;
    void this.router.navigate([], {relativeTo:this.route,queryParams:{view,conversation:conversation.id,page:null},queryParamsHandling:'merge',replaceUrl:true}).then(navigated=>{
      if(navigated && !this.destroyed && this.view===view && this.selected()?.id===conversation.id){
        document.getElementById('inbox-tab-'+view)?.scrollIntoView({block:'nearest',inline:'nearest'});
      }
    });
  }
  emptyTitle(){return this.loading()?'Đang tải…':this.activeQuery?'Không tìm thấy hội thoại':this.view==='waiting'?'Chưa có yêu cầu tiếp nhận':this.view==='accepted'?'Chưa có hội thoại đã tiếp nhận':this.view==='bot'?'Chưa có hội thoại do chatbot phụ trách':this.view==='closed'?'Chưa có hội thoại đã kết thúc':'Chưa có hội thoại';}
  conversationTimeFormat(value:string|null){
    return !value || formatDate(value,'yyyy-MM-dd','en-US','+0700')===formatDate(Date.now(),'yyyy-MM-dd','en-US','+0700') ? 'HH:mm' : 'HH:mm dd/MM';
  }
  stateLabel(c: ConversationState) { return c.status === 'CLOSED' ? 'Đã kết thúc' : c.mode === 'BOT' ? 'Chatbot' : c.mode === 'WAITING_HUMAN' ? 'Yêu cầu tiếp nhận' : 'Đã tiếp nhận'; }
  historyActionLabel(entry: StatusHistoryEntry) { return this.historyActionLabels[entry.action]; }
  private upsertConversation(conversation: ConversationSummary) {
    const selected=this.selected();
    const updateSelected=selected?.id===conversation.id && selected.revision<=conversation.revision;
    if(updateSelected)this.selected.set(conversation);
    const query=this.activeQuery.toLocaleLowerCase('vi');
    const matches=!query || `${conversation.visitorName} ${conversation.lastPreview} ${conversation.id}`.toLocaleLowerCase('vi').includes(query);
    this.conversations.update(items=>{
      const old=items.find(item=>item.id === conversation.id);
      if(old && old.revision > conversation.revision)return items;
      return this.mergeConversations(items.filter(item=>item.id !== conversation.id),matches ? [conversation] : []);
    });
    if(updateSelected)this.followConversationCategory(conversation);
  }
  async select(conversation: ConversationSummary, showMobile = true) {
    if(showMobile)this.mobileChat.set(true);
    if(this.route.snapshot.queryParamMap.get('conversation') === conversation.id)return;
    await this.router.navigate([], {relativeTo:this.route,queryParams:{conversation:conversation.id},queryParamsHandling:'merge'});
  }
  private async openConversation(id: string, conversation?: ConversationSummary, showMobile = true) {
    this.rememberDetailsScroll();this.readyDetailsViewport=undefined;
    this.detailsLoaded={notes:false,'status-history':false};
    const selection = ++this.selection;
    this.selected.set(conversation ?? null); this.messages.set([]); this.pending.set(readPending(this.pendingKey(id)));
    ++this.noteRequest;this.notesLoading.set(false);this.notes.set([]);this.notesMore.set(false);this.noteError.set('');this.noteDraft='';this.noteAttempt=undefined;
    ++this.statusHistoryRequest;this.statusHistoryLoading.set(false);this.statusHistory.set([]);this.statusHistoryMore.set(false);this.statusHistoryError.set('');
    this.draft = ''; this.error.set(''); this.loadingMessages.set(true);
    if(showMobile)this.mobileChat.set(true);
    try {
      const data = await this.api.get<ConversationSnapshot>(`/conversations/${id}/messages`);
      if(selection !== this.selection || this.destroyed)return;
      const listed=this.conversations().find(item=>item.id === id),selected=this.selected();
      const latest=selected?.id===id && (!listed || selected.revision>=listed.revision) ? selected : listed;
      const current=latest && latest.revision>data.conversation.revision ? latest : data.conversation;
      this.selected.set(current);
      this.messages.update(items=>mergeMessages(data.messages,items)); this.hasMore.set(data.hasMore);
      this.upsertConversation(current);
      for(const message of data.messages)this.acknowledge(message);
      this.scrollBottom();
      if(this.notesOpen())void this.loadDetails();
    }catch(error){if(selection === this.selection && !this.destroyed)this.error.set(errorMessage(error));}
    finally{if(selection === this.selection)this.loadingMessages.set(false);}
  }
  async send() {
    const body = this.draft.trim(), conversation = this.selected();
    if (!conversation || !this.canReply() || this.workflowBusy() || !body || body.length > 4000 || this.sending() || this.loadingMessages()) return;
    if (this.pending().length >= 20) { this.error.set('Vui lòng xử lý các tin chưa gửi trước khi gửi thêm'); return; }
    const pending: PendingMessage = {clientMessageId:crypto.randomUUID(),body,createdAt:new Date().toISOString(),status:'sending'};
    this.draft = ''; this.updatePending(conversation.id,items=>[...items,pending]); this.scrollBottom();
    await this.transmit(conversation.id,pending);
  }
  async retry(message: PendingMessage) { if (!this.sending() && this.canReply() && this.selected()) await this.transmit(this.selected()!.id,message); }
  discard(id: string) { if (this.selected()) this.updatePending(this.selected()!.id,items=>items.filter(item=>item.clientMessageId !== id)); }
  private async transmit(id: string, message: PendingMessage) {
    this.sending.set(true); this.error.set('');
    this.updatePending(id,items=>items.map(item=>item.clientMessageId === message.clientMessageId ? {...item,status:'sending'} : item));
    try {
      const result = await this.api.post<SendMessageResult>(`/conversations/${id}/messages`,{clientMessageId:message.clientMessageId,body:message.body});
      this.acknowledge(result.message);
      if (this.selected()?.id === id) { this.messages.update(items=>mergeMessages(items,[result.message])); this.scrollBottom(); }
    } catch (error) {
      const pending = this.selected()?.id === id ? this.pending() : readPending(this.pendingKey(id));
      if (!pending.some(item=>item.clientMessageId === message.clientMessageId)) return;
      this.updatePending(id,items=>items.map(item=>item.clientMessageId === message.clientMessageId ? {...item,status:'failed'} : item));
      const errorText=errorMessage(error);
      if (this.selected()?.id === id) this.error.set(errorText);else this.notices.error(errorText);
    } finally { this.sending.set(false); }
  }
  private acknowledge(message: ChatMessage) {
    if (message.senderType === 'STAFF' && message.senderUserId === this.userId) this.updatePending(message.conversationId,items=>items.filter(item=>item.clientMessageId !== message.clientMessageId));
  }
  private updatePending(id: string, change: (items: PendingMessage[]) => PendingMessage[]) {
    const key = this.pendingKey(id), current = this.selected()?.id === id;
    const next = change(current ? this.pending() : readPending(key));
    if (current) this.pending.set(next);
    persistPending(key,next);
  }
  async loadOlder() {
    const id = this.selected()?.id;
    if (!id || this.loadingHistory() || !this.messages().length) return;
    this.loadingHistory.set(true); const node = this.timeline?.nativeElement, height = node?.scrollHeight || 0;
    try {
      const data = await this.api.get<ConversationSnapshot>(`/conversations/${id}/messages?before=${this.messages()[0]!.sequence}`);
      if (this.selected()?.id !== id) return;
      this.messages.update(items=>mergeMessages(data.messages,items)); this.hasMore.set(data.hasMore);
      for (const message of data.messages) this.acknowledge(message);
      requestAnimationFrame(()=>{if(node)node.scrollTop += node.scrollHeight - height;});
    } catch (error) { this.error.set(errorMessage(error)); } finally { this.loadingHistory.set(false); }
  }
  async workflow(action: 'claim'|'release'|'return-to-bot'|'close', force=false) {
    const c=this.selected(); if(!c || this.workflowBusy() || this.sending() || this.noteSaving())return;
    if((force || action === 'close') && !window.confirm(force ? 'Tiếp quản hội thoại từ người đang phụ trách?' : 'Kết thúc hội thoại này? Khách sẽ cần mở hội thoại mới để nhắn tiếp.'))return;
    this.workflowBusy.set(true);this.error.set('');
    try {
      const result=await this.api.post<{conversation:ConversationSummary}>(`/conversations/${c.id}/${action}`,{expectedVersion:c.stateVersion,force});
      this.upsertConversation(result.conversation);this.notices.success(force?'Đã tiếp quản hội thoại.':{claim:'Đã nhận hội thoại.',release:'Đã trả hội thoại về hàng đợi.','return-to-bot':'Đã trả hội thoại về chatbot.',close:'Đã kết thúc hội thoại.'}[action]);void this.loadList();
    } catch(error) {
      this.error.set(errorMessage(error));
      if(error instanceof HttpErrorResponse && error.status === 409) {
        try { const latest=await this.api.get<ConversationSnapshot>(`/conversations/${c.id}/messages`);this.upsertConversation(latest.conversation); } catch {}
      }
    } finally {this.workflowBusy.set(false);}
  }
  async toggleNotes() {
    if(this.notesOpen()){this.closeNotes();return;}
    this.notesManuallyClosed=false;
    try {sessionStorage.removeItem(this.notesPreferenceKey);} catch {}
    this.notesOpen.set(true);await this.loadDetails();
  }
  closeNotes() {
    this.rememberDetailsScroll();this.readyDetailsViewport=undefined;
    this.notesManuallyClosed=true;this.notesOpen.set(false);
    try {sessionStorage.setItem(this.notesPreferenceKey,'true');} catch {}
  }
  async selectDetailsTab(tab: DetailsTab) {
    if(this.detailsTab() === tab)return;
    this.rememberDetailsScroll();this.readyDetailsViewport=undefined;
    this.detailsTab.set(tab);await this.loadDetails();
  }
  onDetailsTabKey(event: KeyboardEvent) {
    let tab: DetailsTab;
    if(event.key === 'Home')tab='notes';
    else if(event.key === 'End')tab='status-history';
    else if(event.key === 'ArrowRight' || event.key === 'ArrowLeft')tab=this.detailsTab() === 'notes' ? 'status-history' : 'notes';
    else return;
    event.preventDefault();void this.selectDetailsTab(tab);
    document.getElementById('details-tab-'+tab)?.focus({preventScroll:true});
  }
  private loadDetails() { return this.detailsTab() === 'notes' ? this.loadNotes() : this.loadStatusHistory(); }
  private detailsScrollKey(tab: DetailsTab) { return `${this.selected()!.id}:${tab}`; }
  private savedDetailsScroll(tab: DetailsTab): DetailsScrollPosition | undefined {
    return this.selected() ? this.detailsScrollPositions.get(this.detailsScrollKey(tab)) : undefined;
  }
  onDetailsScroll() { this.rememberDetailsScroll(); }
  onDetailsInteraction() {
    const node=this.detailsViewport;
    if(!node || !this.detailsLoaded[this.detailsTab()] || node.dataset['conversationId']!==this.selected()?.id)return;
    cancelAnimationFrame(this.detailsScrollFrame);
    this.readyDetailsViewport=node;
  }
  private rememberDetailsScroll(tab=this.detailsTab(), followBottom=true) {
    const node=this.detailsViewport,c=this.selected();
    if(!node || node!==this.readyDetailsViewport || !c || tab!==this.detailsTab() || node.dataset['conversationId']!==c.id)return;
    const viewportTop=node.getBoundingClientRect().top;
    const anchor=Array.from(node.querySelectorAll<HTMLElement>('[data-detail-id]')).find(item=>item.getBoundingClientRect().bottom>viewportTop+1);
    const position: DetailsScrollPosition={anchorId:anchor?.dataset['detailId'] || null,
      offset:anchor ? anchor.getBoundingClientRect().top-viewportTop : 0,top:node.scrollTop,
      atBottom:followBottom && node.scrollHeight-node.clientHeight-node.scrollTop<=4};
    this.detailsScrollPositions.set(this.detailsScrollKey(tab),position);
  }
  private restoreDetailsScroll(tab=this.detailsTab()) {
    if(tab!==this.detailsTab())return;
    cancelAnimationFrame(this.detailsScrollFrame);
    const id=this.selected()?.id,selection=this.selection;
    this.readyDetailsViewport=undefined;
    this.detailsScrollFrame=requestAnimationFrame(()=>{
      const node=this.detailsViewport;
      if(this.destroyed || selection!==this.selection || id!==this.selected()?.id || tab!==this.detailsTab()
        || !this.notesOpen() || !this.detailsLoaded[tab] || !node || node.dataset['conversationId']!==id || node.dataset['detailsTab']!==tab)return;
      const saved=this.savedDetailsScroll(tab);
      if(!saved || saved.atBottom)node.scrollTop=node.scrollHeight;
      else {
        const anchor=Array.from(node.querySelectorAll<HTMLElement>('[data-detail-id]')).find(item=>item.dataset['detailId']===saved.anchorId);
        if(anchor)node.scrollTop+=anchor.getBoundingClientRect().top-node.getBoundingClientRect().top-saved.offset;
        else node.scrollTop=saved.top;
      }
      this.readyDetailsViewport=node;
    });
  }
  private needsOlderDetails(tab: DetailsTab, oldestId: string | undefined, hasMore: boolean) {
    const saved=this.savedDetailsScroll(tab);
    return hasMore && !!oldestId && !!saved?.anchorId && !saved.atBottom && BigInt(saved.anchorId)<BigInt(oldestId);
  }
  private mergeStatusHistory(incoming: StatusHistoryEntry[], followBottom=true) {
    this.rememberDetailsScroll('status-history',followBottom);
    this.statusHistory.update(items=>[...new Map([...items,...incoming].map(item=>[item.id,item])).values()]
      .sort((a,b)=>BigInt(a.id)<BigInt(b.id)?-1:1));
    this.restoreDetailsScroll('status-history');
  }
  async loadStatusHistory(older = false) {
    const c=this.selected();if(!c || this.statusHistoryLoading())return;
    const selection=this.selection,request=++this.statusHistoryRequest;
    if(older)this.rememberDetailsScroll('status-history',false);
    this.statusHistoryLoading.set(true);this.statusHistoryError.set('');
    try {
      let before=older ? this.statusHistory()[0]?.id : undefined;
      do {
        const result=await this.api.get<StatusHistorySnapshot>(`/conversations/${c.id}/status-history${before?`?before=${before}`:''}`);
        if(selection !== this.selection || request !== this.statusHistoryRequest || this.destroyed)return;
        this.mergeStatusHistory(result.entries,!older);this.statusHistoryMore.set(result.hasMore);
        const oldest=this.statusHistory()[0]?.id;
        if(older || !result.entries.length || oldest===before || !this.needsOlderDetails('status-history',oldest,result.hasMore))break;
        before=oldest;
      } while(true);
      this.detailsLoaded['status-history']=true;
    } catch(error) {
      if(selection === this.selection && request === this.statusHistoryRequest && !this.destroyed)this.statusHistoryError.set(errorMessage(error));
    } finally { if(request === this.statusHistoryRequest){this.statusHistoryLoading.set(false);this.restoreDetailsScroll('status-history');} }
  }
  private mergeNotes(incoming: InternalNote[], followBottom=true) {
    this.rememberDetailsScroll('notes',followBottom);
    this.notes.update(items=>[...new Map([...items,...incoming].map(item=>[item.id,item])).values()].sort((a,b)=>BigInt(a.id)<BigInt(b.id)?-1:1));
    this.restoreDetailsScroll('notes');
  }
  async loadNotes(older=false) {
    const c=this.selected();if(!c || this.notesLoading())return;
    if(older)this.rememberDetailsScroll('notes',false);
    const selection=this.selection,request=++this.noteRequest;this.notesLoading.set(true);this.noteError.set('');
    try {
      let before=older ? this.notes()[0]?.id : undefined;
      do {
        const result=await this.api.get<NotesSnapshot>(`/conversations/${c.id}/notes${before?`?before=${before}`:''}`);
        if(selection !== this.selection || request !== this.noteRequest || this.destroyed)return;
        this.mergeNotes(result.notes,!older);this.notesMore.set(result.hasMore);
        const oldest=this.notes()[0]?.id;
        if(older || !result.notes.length || oldest===before || !this.needsOlderDetails('notes',oldest,result.hasMore))break;
        before=oldest;
      } while(true);
      this.detailsLoaded.notes=true;
    } catch(error) {if(selection === this.selection && request === this.noteRequest && !this.destroyed)this.noteError.set(errorMessage(error));}
    finally{if(request === this.noteRequest){this.notesLoading.set(false);this.restoreDetailsScroll('notes');}}
  }
  async syncBooking(){
    const c=this.selected(),selection=this.selection;
    if(!c||!this.canReply()||this.bookingSyncing())return;
    this.bookingSyncing.set(true);
    try{
      await this.api.post(`/conversations/${c.id}/booking-sync`,{});
      if(selection!==this.selection)return;
      await this.loadNotes();this.notices.success('Đã đồng bộ thông tin đặt phòng vào ghi chú');
    }catch(error){if(selection===this.selection)this.notices.error(errorMessage(error));}
    finally{this.bookingSyncing.set(false);}
  }
  async saveNote() {
    const c=this.selected(),body=this.noteDraft.trim(),selection=this.selection;
    if(!c || !this.canAddNote() || !body || body.length>4000 || this.noteSaving())return;
    if(this.noteAttempt?.body !== body)this.noteAttempt={id:crypto.randomUUID(),body};
    this.noteSaving.set(true);this.noteError.set('');
    try {
      const result=await this.api.post<{note:InternalNote}>(`/conversations/${c.id}/notes`,{clientNoteId:this.noteAttempt.id,body});
      if(selection !== this.selection)return;
      this.mergeNotes([result.note]);this.noteDraft='';this.noteAttempt=undefined;
    }catch(error){
      const message=errorMessage(error);
      if(selection === this.selection)this.noteError.set(message);
      if(selection !== this.selection || !this.notesOpen())this.notices.error(message);
    }
    finally{this.noteSaving.set(false);}
  }
  noteKeydown(event: KeyboardEvent) { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void this.saveNote(); } }
  keydown(event: KeyboardEvent) { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void this.send(); } }
  private nearBottom() { const node = this.timeline?.nativeElement; return !node || node.scrollHeight - node.scrollTop - node.clientHeight < 100; }
  private scrollBottom() { requestAnimationFrame(()=>{const node=this.timeline?.nativeElement;if(node)node.scrollTop=node.scrollHeight;}); }
}
