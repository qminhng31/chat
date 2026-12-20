import { ClearableFieldComponent } from '../../../../../ui/clearable-field.component';
import { NotificationService } from '../../core/notification.service';
import { AfterViewInit, Component, ElementRef, EventEmitter, Input, OnDestroy, Output, ViewChild, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiService, Verification, errorMessage } from '../../core/api.service';
import { AuthStore, User } from '../../core/auth.store';
import { VerificationComponent } from '../verification.component';
import { AvatarStore } from './avatar.store';
import { DobSelectComponent } from './dob-select.component';

export type AccountAction='avatar'|'profile'|'sessions'|'password';
interface Session{id:string;deviceName:string;ip:string;createdAt:string;lastUsedAt:string;isCurrent:boolean;}

@Component({selector:'app-account-dialog',standalone:true,imports: [ClearableFieldComponent,DatePipe,ReactiveFormsModule,VerificationComponent,DobSelectComponent],templateUrl:'./account-dialog.component.html',styleUrl:'./account-dialog.component.css'})
export class AccountDialogComponent implements AfterViewInit,OnDestroy{
  @Input({required:true})kind!:AccountAction;
  @Output()close=new EventEmitter<void>();@Output()saved=new EventEmitter<string>();
  @ViewChild('dialog')dialog!:ElementRef<HTMLDialogElement>;
  @ViewChild('filePicker')filePicker?:ElementRef<HTMLInputElement>;
  readonly store=inject(AuthStore);readonly avatar=inject(AvatarStore);
  private notices=inject(NotificationService);private api=inject(ApiService);private http=inject(HttpClient);private fb=inject(FormBuilder);private router=inject(Router);
  readonly busy=signal(false);readonly error=signal('');readonly editing=signal(false);readonly dobIncomplete=signal(false);
  readonly verification=signal<Verification|null>(null);readonly sessions=signal<Session[]>([]);readonly loadingSessions=signal(false);
  readonly showCurrent=signal(false);readonly showNew=signal(false);readonly showConfirm=signal(false);
  readonly pendingAvatar=signal<Blob|null>(null);readonly avatarPreview=signal<string|null>(null);
  private pendingProfile:ReturnType<typeof this.profile.getRawValue>|null=null;private destroyed=false;
  profile=this.fb.nonNullable.group({fullName:[this.store.user()!.fullName,[Validators.required,Validators.minLength(2)]],dob:[this.store.user()!.dob||''],gender:[this.store.user()!.gender||'OTHER'],email:[this.store.user()!.email,[Validators.required,Validators.email]],phone:[this.store.user()!.phone,Validators.required]});
  passwords=this.fb.nonNullable.group({currentPassword:['',Validators.required],newPassword:['',Validators.required],confirmPassword:['',Validators.required],logoutOtherDevices:[false]});
  get title(){return{avatar:'Ảnh đại diện',profile:'Thông tin cá nhân',sessions:'Thiết bị đăng nhập',password:'Đổi mật khẩu'}[this.kind];}
  get genderLabel(){const gender=this.store.user()?.gender;return gender==='MALE'?'Nam':gender==='FEMALE'?'Nữ':gender==='OTHER'?'Khác':'Chưa cập nhật';}
  get dobLabel(){return this.store.user()?.dob?.split('-').reverse().join('/')||'Chưa cập nhật';}
  get phoneLabel(){return this.displayPhone(this.store.user()?.phone||'');}
  get pendingEmail(){return this.pendingProfile?.email||this.profile.controls.email.value;}
  get pendingPhone(){return this.pendingProfile?.phone||this.profile.controls.phone.value;}
  private displayPhone(value:string){return value.startsWith('+84')?'0'+value.slice(3):value;}
  private canonicalPhone(value:string){const phone=value.replace(/[\s().-]/g,'');return phone.startsWith('0')?'+84'+phone.slice(1):phone.startsWith('84')?'+'+phone:phone;}
  get contactChanged(){const value=this.profile.getRawValue(),user=this.store.user();return !!user&&(value.email.trim().toLowerCase()!==user.email||this.canonicalPhone(value.phone)!==user.phone);}
  get hasChanges(){const value=this.profile.getRawValue(),user=this.store.user();return !!user&&(this.contactChanged||value.fullName.trim()!==user.fullName||value.dob!==(user.dob||'')||value.gender!==(user.gender||'OTHER'));}
  ngAfterViewInit(){this.dialog.nativeElement.showModal();if(this.kind==='sessions')void this.loadSessions();}
  ngOnDestroy(){this.destroyed=true;const preview=this.avatarPreview();if(preview)URL.revokeObjectURL(preview);if(this.dialog?.nativeElement.open)this.dialog.nativeElement.close();}
  dismiss(event?:Event){event?.preventDefault();if(!this.busy())this.close.emit();}
  startEdit(){const user=this.store.user()!;this.profile.reset({fullName:user.fullName,dob:user.dob||'',gender:user.gender||'OTHER',email:user.email,phone:this.displayPhone(user.phone)});this.dobIncomplete.set(false);this.error.set('');this.editing.set(true);}
  cancelEdit(){this.editing.set(false);this.verification.set(null);this.error.set('');this.pendingProfile=null;}
  private async perform(action:()=>Promise<void>){if(this.busy())return;this.busy.set(true);this.error.set('');try{await action();}catch(error){if(!this.destroyed){this.error.set(errorMessage(error));}}finally{this.busy.set(false);}}
  private finish(user:User,message:string){if(this.destroyed)return;this.store.user.set(user);this.saved.emit(message);this.close.emit();}
  async saveProfile(){
    if(this.profile.invalid||this.dobIncomplete()){this.profile.markAllAsTouched();this.error.set('Vui lòng kiểm tra họ tên, ngày sinh, email và số điện thoại');return;}
    if(!this.hasChanges)return;
    await this.perform(async()=>{
      const values=this.profile.getRawValue();
      if(this.contactChanged){this.pendingProfile=values;this.verification.set(await this.api.post<Verification>('/users/me/contact/start',{email:values.email.trim().toLowerCase(),phone:values.phone}));this.notices.success('Đã gửi mã xác minh thông tin liên hệ.');}
      else{const result=await this.api.put<{user:User;message:string}>('/users/me',{fullName:values.fullName,dob:values.dob||null,gender:values.gender});this.finish(result.user,result.message);}
    });
  }
  async completeProfile(){await this.perform(async()=>{const values=this.pendingProfile!;const result=await this.api.put<{user:User;message:string}>('/users/me/contact',{verificationId:this.verification()!.verificationId,fullName:values.fullName,dob:values.dob||null,gender:values.gender});this.finish(result.user,result.message);});}
  async changePassword(){
    if(this.passwords.invalid){this.passwords.markAllAsTouched();this.error.set('Vui lòng nhập mật khẩu hiện tại, mật khẩu mới và xác nhận mật khẩu');return;}
    if(this.passwords.controls.newPassword.value!==this.passwords.controls.confirmPassword.value){this.passwords.markAllAsTouched();this.error.set('Mật khẩu xác nhận không khớp');return;}
    await this.perform(async()=>{const result=await this.api.put<{message:string}>('/auth/password',this.passwords.getRawValue());this.passwords.reset();this.saved.emit(result.message);this.close.emit();});
  }
  async loadSessions(){this.loadingSessions.set(true);this.error.set('');try{this.sessions.set((await this.api.get<{sessions:Session[]}>('/auth/sessions')).sessions);}catch(error){this.error.set(errorMessage(error));}finally{this.loadingSessions.set(false);}}
  async revoke(session:Session){
    if(!window.confirm(session.isCurrent?'Đăng xuất thiết bị hiện tại?':'Đăng xuất thiết bị này?'))return;
    await this.perform(async()=>{await this.api.delete('/auth/sessions/'+session.id);if(session.isCurrent){this.close.emit();this.store.clear();await this.router.navigateByUrl('/login');this.notices.success('Đã đăng xuất thiết bị hiện tại.');}else{await this.loadSessions();this.notices.success('Đã đăng xuất thiết bị.');}});
  }
  async revokeOthers(){if(!window.confirm('Đăng xuất tất cả thiết bị khác?'))return;await this.perform(async()=>{await this.api.delete('/auth/sessions/others');await this.loadSessions();this.notices.success('Đã đăng xuất các thiết bị khác.');});}
  async pickAvatar(event:Event){
    const file=(event.target as HTMLInputElement).files?.[0];if(!file)return;
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>5*1024*1024){this.error.set('Chọn ảnh PNG, JPG hoặc WEBP, tối đa 5 MB');return;}
    this.busy.set(true);this.error.set('');
    try{
      const bitmap=await createImageBitmap(file);
      const ratio=Math.min(1,512/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
      const context=canvas.getContext('2d');if(!context)throw new Error();context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
      const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error()),'image/jpeg',.88));
      if(this.destroyed)return;const previous=this.avatarPreview();if(previous)URL.revokeObjectURL(previous);
      this.pendingAvatar.set(blob);this.avatarPreview.set(URL.createObjectURL(blob));
    }catch{this.error.set('Không đọc được ảnh, vui lòng chọn ảnh khác');}finally{this.busy.set(false);}
  }
  async saveAvatar(){if(!this.pendingAvatar())return;await this.perform(async()=>{const result=await firstValueFrom(this.http.put<{user:User;message:string}>('/api/users/me/avatar',this.pendingAvatar()));this.finish(result.user,result.message);});}
}
