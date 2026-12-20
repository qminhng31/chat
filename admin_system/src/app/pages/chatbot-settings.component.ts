import { ClearableFieldComponent } from '../../../../ui/clearable-field.component';
import { Component, HostListener, OnDestroy, OnInit, ViewChild, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute,Router } from '@angular/router';
import { combineLatest, type Subscription } from 'rxjs';
import { ChatbotDocumentsComponent } from './chatbot-documents.component';
import { ChatbotTrialsComponent } from './chatbot-trials.component';
import { NotificationService } from '../core/notification.service';
import { HttpErrorResponse } from '@angular/common/http';
import { ApiService, errorMessage } from '../core/api.service';
import { CHATBOT_LANGUAGES, WEEK_DAYS, DEFAULT_CHATBOT_SETTINGS, SETTINGS_FIELD_LABELS,
  type ChatbotLanguage, type ChatbotSettings, type ChatbotSettingsSnapshot, type SettingsHistoryDetail,
  type SettingsHistoryEntry, type SettingsHistoryPage } from '../../../../backend/src/modules/chatbot-settings/contracts';

type ConfigTab='settings'|'documents'|'trials'|'history';
type TrialTab='settings'|'documents';
type SettingSection='identity'|'greeting'|'languages'|'suggestions'|'hours';
@Component({standalone:true,imports: [ClearableFieldComponent,FormsModule,DatePipe,ChatbotDocumentsComponent,ChatbotTrialsComponent],templateUrl:'./chatbot-settings.component.html',styleUrl:'./chatbot-settings.component.css'})
export class ChatbotSettingsComponent implements OnInit, OnDestroy {
  private notices=inject(NotificationService);private api=inject(ApiService);private route=inject(ActivatedRoute);private router=inject(Router);
  @ViewChild(ChatbotDocumentsComponent) documentsEditor?:ChatbotDocumentsComponent;
  readonly configTabs:readonly {id:ConfigTab;label:string}[]=[{id:'settings',label:'Thiết lập'},{id:'documents',label:'Tài liệu'},{id:'trials',label:'Phiên chạy thử'},{id:'history',label:'Lịch sử thay đổi'}];
  readonly trialTabs:readonly {id:TrialTab;label:string}[]=[{id:'settings',label:'Thiết lập'},{id:'documents',label:'Tài liệu'}];
  readonly settingSections:readonly {id:SettingSection;label:string;fields:(keyof ChatbotSettings)[]}[]=[
    {id:'identity',label:'Nhận diện chatbot',fields:['name','logoDataUrl']},
    {id:'greeting',label:'Lời chào',fields:['greeting']},{id:'languages',label:'Ngôn ngữ hỗ trợ',fields:['languages']},
    {id:'suggestions',label:'Câu hỏi gợi ý',fields:['suggestedQuestions']},{id:'hours',label:'Giờ trực',fields:['workingHours']},
  ];
  readonly weekDays=WEEK_DAYS;readonly tab=signal<ConfigTab>('settings');readonly section=signal<SettingSection>('identity');readonly applying=signal(false);readonly copied=signal(false);
  trialId:string|undefined;apiPrefix='/admin/chatbot';private routeSubscription?:Subscription;private scopeInitialized=false;
  readonly languages=CHATBOT_LANGUAGES; readonly fieldLabels=SETTINGS_FIELD_LABELS;
  readonly saved=signal<ChatbotSettingsSnapshot|null>(null);
  readonly loading=signal(true);readonly saving=signal(false);readonly logoLoading=signal(false);
  readonly error=signal('');readonly errors=signal<Record<string,string>>({});
  readonly conflict=signal(false);readonly historyLoading=signal(false);readonly historyError=signal('');
  readonly history=signal<SettingsHistoryEntry[]>([]);readonly historyCursor=signal<string|null>(null);
  readonly selectedHistory=signal<string|null>(null);readonly historyDetail=signal<SettingsHistoryDetail|null>(null);readonly detailLoading=signal(false);
  draft:ChatbotSettings=structuredClone(DEFAULT_CHATBOT_SETTINGS);
  private destroyed=false;private loadRequest=0;private historyRequest=0;private detailRequest=0;private logoRequest=0;
  ngOnInit(){
    this.routeSubscription=combineLatest([this.route.paramMap,this.route.queryParamMap,this.route.data]).subscribe(([scope,params,data])=>{
      const id=scope.get('trialId')||undefined,scopeChanged=!this.scopeInitialized||id!==this.trialId;
      const requested=params.get('tab'),next:ConfigTab=data['configTab']==='trials'?'trials':requested==='history'&&!id?'history':requested==='documents'?'documents':requested==='trials'&&!id?'trials':'settings';
      const tabChanged=scopeChanged||this.tab()!==next;
      if(scopeChanged){
        this.scopeInitialized=true;this.trialId=id;this.apiPrefix='/admin/chatbot'+(id?'/trials/'+id:'');
        this.resetHistory();++this.logoRequest;this.logoLoading.set(false);
        this.saved.set(null);this.copied.set(false);void this.load();
      }
      this.tab.set(next);this.section.set(this.settingSections.find(item=>item.id===params.get('section'))?.id||'identity');
      if(next==='history'&&tabChanged)void this.refreshHistory();
    });
  }
  ngOnDestroy(){this.destroyed=true;this.routeSubscription?.unsubscribe();++this.logoRequest;}
  isDirty(){return !!this.saved() && JSON.stringify(this.draft)!==JSON.stringify(this.saved()!.settings);}
  mainTab():ConfigTab{return this.trialId?'trials':this.tab();}
  shift(day:number){return this.draft.workingHours.find(item=>item.day===day)!;}
  async selectTab(tab:ConfigTab){
    if(!this.trialId&&this.tab()===tab)return;if(!this.confirmLeave())return;if(this.isDirty())this.reset();
    if(tab==='trials'){await this.router.navigateByUrl('/chatbot/trials');return;}
    await this.router.navigate(['/chatbot'],{queryParams:{tab:tab==='settings'?null:tab,section:!this.trialId&&this.section()!=='identity'?this.section():null}});
  }
  async selectTrialTab(tab:TrialTab){
    if(!this.trialId||this.tab()===tab)return;if(!this.confirmLeave())return;if(this.isDirty())this.reset();
    await this.router.navigate(['/chatbot/trials',this.trialId],{queryParams:{tab:tab==='settings'?null:tab,section:this.section()==='identity'?null:this.section()}});
  }
  async selectSection(section:SettingSection){
    if(this.section()===section)return;
    await this.router.navigate([],{relativeTo:this.route,queryParams:{section:section==='identity'?null:section},queryParamsHandling:'merge'});
  }
  sectionHasErrors(section:SettingSection){return this.settingSections.find(item=>item.id===section)!.fields.some(field=>!!this.errors()[field]);}
  async onTabKey(event:KeyboardEvent,trial=false){
    const tabs=trial?this.trialTabs:this.configTabs,index=tabs.findIndex(item=>item.id===(trial?this.tab():this.mainTab()));let target:number;
    if(event.key==='ArrowRight')target=(index+1)%tabs.length;else if(event.key==='ArrowLeft')target=(index+tabs.length-1)%tabs.length;else if(event.key==='Home')target=0;else if(event.key==='End')target=tabs.length-1;else return;
    event.preventDefault();const next=tabs[target].id;if(trial&&(next==='settings'||next==='documents'))await this.selectTrialTab(next);else await this.selectTab(next);document.getElementById((trial?'trial-config-tab-':'config-tab-')+next)?.focus();
  }
  async documentsChanged(){await this.load();}
  async copyLink(){const url=this.saved()?.trial?.chatboxUrl;if(!url)return;try{await navigator.clipboard.writeText(url);this.copied.set(true);this.notices.success('Đã sao chép link chatbox chạy thử.');setTimeout(()=>this.copied.set(false),2000);}catch{this.error.set('Không copy được, hãy chọn đường dẫn và sao chép');}}
  async apply(){
    const current=this.saved();if(!current?.trial||this.applying()||this.isDirty()||this.documentsEditor?.hasUnsaved()||this.documentsEditor?.busy())return;
    this.error.set('');this.applying.set(true);
    try{
      const live=await this.api.get<ChatbotSettingsSnapshot>('/admin/chatbot/settings');
      if(!window.confirm('Áp dụng toàn bộ thiết lập và tài liệu của “'+current.trial.name+'” lên cấu hình thật và đóng phiên này?'))return;
      await this.api.post(this.apiPrefix+'/apply',{expectedRevision:current.revision,expectedLiveRevision:live.revision});
      await this.router.navigateByUrl('/chatbot/trials');this.notices.success('Đã áp dụng cấu hình phiên chạy thử và đóng phiên.');
    }catch(error){const message=errorMessage(error);if(error instanceof HttpErrorResponse&&error.status===409)await this.load();this.error.set(message);}
    finally{this.applying.set(false);}
  }
  @HostListener('window:beforeunload',['$event']) beforeUnload(event:BeforeUnloadEvent){if(this.isDirty()||this.documentsEditor?.hasUnsaved()){event.preventDefault();event.returnValue='';}}
  confirmLeave(){return (!this.isDirty()&&!this.documentsEditor?.hasUnsaved()) || window.confirm('Bạn có thay đổi chưa áp dụng. Rời trang và bỏ các thay đổi này?');}
  async load(){
    if(this.saved() && this.isDirty() && !window.confirm('Tải cấu hình đang dùng và bỏ các thay đổi chưa áp dụng?'))return;
    const request=++this.loadRequest;this.loading.set(true);this.error.set('');
    try{const result=await this.api.get<ChatbotSettingsSnapshot>(this.apiPrefix+'/settings');if(this.destroyed || request!==this.loadRequest)return;
      this.saved.set(result);this.draft=structuredClone(result.settings);this.errors.set({});this.conflict.set(false);
    }catch(error){if(request===this.loadRequest && !this.destroyed)this.error.set(errorMessage(error));}
    finally{if(request===this.loadRequest)this.loading.set(false);}
  }
  toggleLanguage(code:ChatbotLanguage,checked:boolean){
    this.draft.languages=checked?[...this.draft.languages,code]:this.draft.languages.filter(value=>value!==code);
    
  }
  addQuestion(){if(this.draft.suggestedQuestions.length<8)this.draft.suggestedQuestions.push('');}
  removeQuestion(index:number){this.draft.suggestedQuestions.splice(index,1);}
  moveQuestion(index:number,delta:number){const target=index+delta;if(target<0 || target>=this.draft.suggestedQuestions.length)return;
    [this.draft.suggestedQuestions[index],this.draft.suggestedQuestions[target]]=[this.draft.suggestedQuestions[target]!,this.draft.suggestedQuestions[index]!];}
  reset(){++this.logoRequest;this.logoLoading.set(false);if(this.saved())this.draft=structuredClone(this.saved()!.settings);this.errors.set({});this.error.set('');}
  async cancelChanges(){if(this.saving()||this.loading())return;this.reset();if(this.conflict())await this.load();}
  removeLogo(){++this.logoRequest;this.logoLoading.set(false);this.draft.logoDataUrl=null;this.clearError('logoDataUrl');}
  private clearError(field:string){this.errors.update(current=>{const next={...current};delete next[field];return next;});}
  async chooseLogo(event:Event){
    const input=event.target as HTMLInputElement,file=input.files?.[0];input.value='';if(!file)return;
    const request=++this.logoRequest;this.logoLoading.set(false);this.clearError('logoDataUrl');
    if(!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size>5*1024*1024){this.errors.update(value=>({...value,logoDataUrl:'Chọn ảnh PNG, JPG hoặc WebP tối đa 5 MB'}));return;}
    this.logoLoading.set(true);let bitmap:ImageBitmap|undefined;
    try{
      bitmap=await createImageBitmap(file);if(!bitmap.width || !bitmap.height || bitmap.width>16000 || bitmap.height>16000)throw new Error();
      let data:string|null=null;
      for(const limit of [128,96,64]){
        const scale=Math.min(1,limit/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');
        canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
        const context=canvas.getContext('2d');if(!context)throw new Error();context.drawImage(bitmap,0,0,canvas.width,canvas.height);
        const candidate=canvas.toDataURL('image/webp',.85);if(candidate.startsWith('data:image/webp;base64,') && candidate.length<=24000){data=candidate;break;}
      }
      if(!data)throw new Error();if(request!==this.logoRequest || this.destroyed)return;this.draft.logoDataUrl=data;
    }catch{if(request===this.logoRequest && !this.destroyed)this.errors.update(value=>({...value,logoDataUrl:'Không đọc được ảnh, vui lòng chọn ảnh khác'}));}
    finally{bitmap?.close();if(request===this.logoRequest)this.logoLoading.set(false);}
  }
  private validate(){
    const errors:Record<string,string>={};
    if(!this.draft.name.trim())errors['name']='Nhập tên chatbot';
    if(!this.draft.greeting.trim())errors['greeting']='Nhập lời chào';
    if(!this.draft.languages.length)errors['languages']='Chọn ít nhất một ngôn ngữ';
    const questions=this.draft.suggestedQuestions.map(value=>value.trim());
    if(questions.some(value=>!value))errors['suggestedQuestions']='Điền nội dung hoặc xóa câu hỏi đang để trống';
    else if(new Set(questions.map(value=>value.toLocaleLowerCase('vi'))).size!==questions.length)errors['suggestedQuestions']='Câu hỏi gợi ý không được trùng nhau';
    this.errors.set(errors);const first=this.settingSections.find(item=>item.fields.some(field=>!!errors[field]));if(first){void this.selectSection(first.id);}return !Object.keys(errors).length;
  }
  async save(){
    const current=this.saved();if(!current || this.saving() || this.logoLoading() || !this.isDirty() || !this.validate())return;
    this.saving.set(true);this.error.set('');
    const settings=structuredClone(this.draft);settings.name=settings.name.trim();settings.greeting=settings.greeting.trim();
    const prefix=this.apiPrefix;
    settings.suggestedQuestions=settings.suggestedQuestions.map(value=>value.trim());
    try{
      const result=await this.api.put<ChatbotSettingsSnapshot>(prefix+'/settings',{expectedRevision:current.revision,settings});
      if(this.destroyed||prefix!==this.apiPrefix)return;this.saved.set(result);this.draft=structuredClone(result.settings);this.conflict.set(false);this.errors.set({});
      this.notices.success(this.trialId?'Đã lưu cấu hình phiên chạy thử.':'Đã áp dụng cấu hình chatbot.');
    }catch(error){if(this.destroyed||prefix!==this.apiPrefix)return;this.error.set(errorMessage(error));
      if(error instanceof HttpErrorResponse){this.errors.set(error.error?.errors || {});if(error.status===409)this.conflict.set(true);}
    }finally{this.saving.set(false);}
  }
  async refreshHistory(){
    this.resetHistory();await this.loadHistory();
  }
  private resetHistory(){++this.historyRequest;++this.detailRequest;this.historyLoading.set(false);this.detailLoading.set(false);this.history.set([]);this.historyCursor.set(null);this.selectedHistory.set(null);this.historyDetail.set(null);}
  async loadHistory(more=false){
    if(this.historyLoading())return;const request=++this.historyRequest;this.historyLoading.set(true);this.historyError.set('');
    try{
      const cursor=more?this.historyCursor():null;
      const page=await this.api.get<SettingsHistoryPage>(this.apiPrefix+'/settings/history'+(cursor?'?before='+cursor:''));
      if(request!==this.historyRequest || this.destroyed)return;
      this.history.update(entries=>more?[...entries,...page.entries]:page.entries);this.historyCursor.set(page.nextCursor);
    }catch(error){if(request===this.historyRequest && !this.destroyed)this.historyError.set(errorMessage(error));}
    finally{if(request===this.historyRequest)this.historyLoading.set(false);}
  }
  async showHistory(entry:SettingsHistoryEntry){
    const request=++this.detailRequest;this.selectedHistory.set(entry.id);this.historyDetail.set(null);this.detailLoading.set(true);this.historyError.set('');
    try{const detail=await this.api.get<SettingsHistoryDetail>(this.apiPrefix+'/settings/history/'+entry.id);if(request===this.detailRequest && !this.destroyed)this.historyDetail.set(detail);}
    catch(error){if(request===this.detailRequest && !this.destroyed)this.historyError.set(errorMessage(error));}
    finally{if(request===this.detailRequest)this.detailLoading.set(false);}
  }
  formatValue(settings:ChatbotSettings,key:keyof ChatbotSettings){
    if(key==='workingHours')return this.weekDays.map(day=>{const shift=settings.workingHours.find(item=>item.day===day.day);return day.label+': '+(shift?.enabled?shift.start+' – '+shift.end:'Nghỉ');}).join('\n');
    if(key==='languages')return this.languages.filter(item=>settings.languages.includes(item.code)).map(item=>item.label).join(', ');
    if(key==='suggestedQuestions')return settings.suggestedQuestions.length?settings.suggestedQuestions.map((value,i)=>`${i+1}. ${value}`).join('\n'):'Không có câu hỏi gợi ý';
    return String(settings[key]||'Chưa thiết lập');
  }
}
