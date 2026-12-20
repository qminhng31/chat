import { ClearableFieldComponent } from '../../../../ui/clearable-field.component';
import { NotificationService } from '../core/notification.service';
import { Component,ElementRef,OnInit,ViewChild,inject,signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService,errorMessage } from '../core/api.service';
import type {TrialSummary} from '../../../../backend/src/modules/chatbot-settings/contracts';
@Component({selector:'app-chatbot-trials',standalone:true,imports: [ClearableFieldComponent,DatePipe,FormsModule,RouterLink],templateUrl:'./chatbot-trials.component.html',styleUrl:'./chatbot-trials.component.css'})
export class ChatbotTrialsComponent implements OnInit{
  private notices=inject(NotificationService);private api=inject(ApiService);@ViewChild('createDialog') createDialog?:ElementRef<HTMLDialogElement>;
  readonly trials=signal<TrialSummary[]>([]);readonly loading=signal(true);readonly saving=signal(false);readonly error=signal('');readonly total=signal(0);readonly page=signal(1);readonly copied=signal('');name='';
  ngOnInit(){void this.load();}
  async load(page=1){this.loading.set(true);this.error.set('');try{const result=await this.api.get<{trials:TrialSummary[];total:number}>('/admin/chatbot/trials?page='+page);this.trials.set(result.trials);this.total.set(result.total);this.page.set(page);}catch(error){this.error.set(errorMessage(error));}finally{this.loading.set(false);}}
  openCreate(){this.name='';this.error.set('');this.createDialog?.nativeElement.showModal();}
  async create(){if(this.saving()||!this.name.trim())return;this.saving.set(true);this.error.set('');try{await this.api.post('/admin/chatbot/trials',{name:this.name.trim()});this.createDialog?.nativeElement.close();this.notices.success('Đã tạo phiên chạy thử “'+this.name.trim()+'”.');await this.load();}catch(error){this.error.set(errorMessage(error));}finally{this.saving.set(false);}}
  status(trial:TrialSummary){return trial.status==='ACTIVE'?'Đang mở':trial.closedReason==='APPLIED'?'Đã áp dụng':'Đã hết hạn';}
  async copy(trial:TrialSummary){try{await navigator.clipboard.writeText(trial.chatboxUrl);this.copied.set(trial.id);this.notices.success('Đã sao chép link chatbox chạy thử.');setTimeout(()=>this.copied.set(''),2000);}catch{this.error.set('Không sao chép được, bạn có thể mở phiên và chọn đường dẫn để sao chép');}}
}
