import { ClearableFieldComponent } from '../../../../ui/clearable-field.component';
import { NotificationService } from '../core/notification.service';
import { Component, EventEmitter, Input, OnInit, Output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { inject } from '@angular/core';
import { ApiService, errorMessage, Verification } from '../core/api.service';

@Component({
  selector: 'app-verification', standalone: true, imports: [ClearableFieldComponent,FormsModule],
  template: `
    <p class="mt-4 text-sm text-ink">{{needsEmail && needsPhone ? 'Xác minh cả email và số điện thoại.' : 'Xác minh thông tin liên hệ đã thay đổi.'}} Mã có hiệu lực trong 10 phút.</p>
    @if(verification.devCodes;as codes){<div class="dev-note"><strong>Mã xác minh phát triển · chưa gửi email/SMS</strong><br>@if(needsEmail){Email: <code>{{codes.email}}</code>}@if(needsEmail && needsPhone){ · }@if(needsPhone){SĐT: <code>{{codes.phone}}</code>}</div>}
    @if(error()){<div class="alert error" role="alert">{{error()}}</div>}
    @if(needsEmail){<div class="verify-box mt-4 border border-hairline bg-white" [class]="dialogMode ? 'rounded-lg p-4' : 'rounded-md p-3'"><div class="flex items-start justify-between gap-3"><label for="email-code" class="min-w-0 break-words text-sm font-semibold text-ink">{{email}}</label><span class="shrink-0 text-sm font-medium" [class]="emailVerified()?'text-ink':'text-ink'">{{emailVerified()?'Đã xác minh':'Email'}}</span></div><div class="mt-4 flex gap-2" [class.flex-col]="!dialogMode"><app-clearable-field><input class="w-full min-w-0 rounded-md border border-hairline bg-canvas-soft px-4 py-3 text-sm text-ink" id="email-code" aria-label="Mã xác minh email" placeholder="Nhập OTP" autocomplete="one-time-code" inputmode="numeric" maxlength="64" [(ngModel)]="emailCode" [disabled]="emailVerified()"></app-clearable-field><button class="shrink-0 rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-white hover:bg-primary-pressed disabled:bg-canvas-tint" type="button" (click)="verify('EMAIL')" [disabled]="busy() || emailVerified()">Xác minh</button></div></div>}
    @if(needsPhone){<div class="verify-box mt-4 border border-hairline bg-white" [class]="dialogMode ? 'rounded-lg p-4' : 'rounded-md p-3'"><div class="flex items-start justify-between gap-3"><label for="phone-code" class="min-w-0 break-words text-sm font-semibold text-ink">{{phone}}</label><span class="shrink-0 text-sm font-medium" [class]="phoneVerified()?'text-ink':'text-ink'">{{phoneVerified()?'Đã xác minh':'SĐT'}}</span></div><div class="mt-4 flex gap-2" [class.flex-col]="!dialogMode"><app-clearable-field><input class="w-full min-w-0 rounded-md border border-hairline bg-canvas-soft px-4 py-3 text-sm text-ink" id="phone-code" aria-label="Mã xác minh số điện thoại" placeholder="Nhập OTP" inputmode="numeric" maxlength="64" [(ngModel)]="phoneCode" [disabled]="phoneVerified()"></app-clearable-field><button class="shrink-0 rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-white hover:bg-primary-pressed disabled:bg-canvas-tint" type="button" (click)="verify('PHONE')" [disabled]="busy() || phoneVerified()">Xác minh</button></div></div>}
    <div class="mt-6 flex gap-2" [class]="dialogMode ? '-mx-5 -mb-5 justify-end bg-canvas-tint px-5 py-4' : 'flex-col-reverse'">
      <button type="button" class="button secondary" [disabled]="busy()" (click)="back.emit()">{{dialogMode?'Quay lại':'Quay lại / yêu cầu mã mới'}}</button>
      <button type="button" class="button" [class.primary]="dialogMode" [disabled]="busy() || !emailVerified() || !phoneVerified()" (click)="completed.emit()">{{continueLabel}}</button>
    </div>
  `,
})
export class VerificationComponent implements OnInit {
  private notices=inject(NotificationService);private api = inject(ApiService);
  @Input({ required: true }) verification!: Verification;
  @Input() dialogMode = false;
  @Input() endpoint = '/auth/register/verify';
  @Input() email = ''; @Input() phone = ''; @Input() continueLabel = 'Tiếp tục';
  @Output() completed = new EventEmitter<void>(); @Output() back = new EventEmitter<void>();
  emailCode = ''; phoneCode = '';
  readonly emailVerified = signal(false); readonly phoneVerified = signal(false);
  readonly busy = signal(false); readonly error = signal('');
  get needsEmail(){return this.verification.emailNeedsVerification !== false;}
  get needsPhone(){return this.verification.phoneNeedsVerification !== false;}
  ngOnInit(){this.emailVerified.set(!this.needsEmail);this.phoneVerified.set(!this.needsPhone);}
  async verify(channel: 'EMAIL' | 'PHONE') {
    const code = channel === 'EMAIL' ? this.emailCode : this.phoneCode;
    if (!/^\d{1,64}$/.test(code)) { this.error.set('Nhập mã xác minh bằng số'); return; }
    this.busy.set(true); this.error.set('');
    try {
      await this.api.post(this.endpoint, { verificationId: this.verification.verificationId, channel, code });
      (channel === 'EMAIL' ? this.emailVerified : this.phoneVerified).set(true);this.notices.success(channel==='EMAIL'?'Đã xác minh email.':'Đã xác minh số điện thoại.');
    } catch (error) { this.error.set(errorMessage(error)); }
    finally { this.busy.set(false); }
  }
}
