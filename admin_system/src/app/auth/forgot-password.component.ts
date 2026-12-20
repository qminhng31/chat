import { ClearableFieldComponent } from '../../../../ui/clearable-field.component';
import { NotificationService } from '../core/notification.service';
import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService, errorMessage, Verification } from '../core/api.service';
import { AuthLayoutComponent } from '../shared/auth-layout.component';
import { VerificationComponent } from '../shared/verification.component';

@Component({
  standalone: true, imports: [ClearableFieldComponent,ReactiveFormsModule, RouterLink, AuthLayoutComponent, VerificationComponent],
  templateUrl: './forgot-password.component.html',
})
export class ForgotPasswordComponent {
  private notices=inject(NotificationService);private fb = inject(FormBuilder); private api = inject(ApiService);
  readonly showPassword = signal(false); readonly showConfirm = signal(false);
  readonly step = signal(1); readonly loading = signal(false); readonly error = signal(''); readonly verification = signal<Verification | null>(null);
  identity = this.fb.nonNullable.group({ fullName: ['', Validators.required], email: ['', [Validators.required, Validators.email]], phone: ['', Validators.required] });
  passwords = this.fb.nonNullable.group({ newPassword: ['', Validators.required], confirmPassword: ['', Validators.required] });
  async start() {
    if (this.loading()) return;
    if (this.identity.invalid) { this.identity.markAllAsTouched(); this.error.set('Điền đầy đủ họ tên, email và số điện thoại'); return; }
    this.loading.set(true); this.error.set('');
    try { this.verification.set(await this.api.post<Verification>('/auth/forgot/start', this.identity.getRawValue())); this.step.set(2);this.notices.success('Đã gửi mã xác minh khôi phục tài khoản.'); }
    catch (error) { this.error.set(errorMessage(error)); } finally { this.loading.set(false); }
  }
  async reset() {
    if (this.loading()) return;
    if (this.passwords.invalid) { this.passwords.markAllAsTouched(); this.error.set('Vui lòng nhập mật khẩu mới và xác nhận mật khẩu'); return; }
    if (this.passwords.controls.newPassword.value !== this.passwords.controls.confirmPassword.value) { this.passwords.markAllAsTouched(); this.error.set('Mật khẩu xác nhận không khớp'); return; }
    this.loading.set(true); this.error.set('');
    try { await this.api.post('/auth/forgot/reset', { verificationId: this.verification()!.verificationId, newPassword: this.passwords.controls.newPassword.value }); this.step.set(4);this.notices.success('Đã đặt lại mật khẩu.'); this.passwords.reset(); }
    catch (error) { this.error.set(errorMessage(error)); } finally { this.loading.set(false); }
  }
}
