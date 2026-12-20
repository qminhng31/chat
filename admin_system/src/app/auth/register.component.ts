import { ClearableFieldComponent } from '../../../../ui/clearable-field.component';
import { NotificationService } from '../core/notification.service';
import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService, errorMessage, Verification } from '../core/api.service';
import { DobSelectComponent } from '../shared/account/dob-select.component';
import { User } from '../core/auth.store';
import { AuthLayoutComponent } from '../shared/auth-layout.component';
import { VerificationComponent } from '../shared/verification.component';

@Component({
  standalone: true, imports: [ClearableFieldComponent,ReactiveFormsModule, RouterLink, AuthLayoutComponent, VerificationComponent, DobSelectComponent],
  templateUrl: './register.component.html',
})
export class RegisterComponent {
  private notices=inject(NotificationService);private fb = inject(FormBuilder); private api = inject(ApiService);
  readonly dobIncomplete = signal(false); readonly loading = signal(false); readonly error = signal('');
  readonly showPassword = signal(false); readonly showConfirm = signal(false);
  readonly verification = signal<Verification | null>(null); readonly created = signal<User | null>(null);
  form = this.fb.nonNullable.group({ code: ['', [Validators.required, Validators.pattern(/^[0-9]{4}$/)]], fullName: ['', [Validators.required, Validators.minLength(2)]], dob: [''], gender: ['OTHER'], email: ['', [Validators.required, Validators.email]], phone: ['', Validators.required], password: ['', Validators.required], confirmPassword: ['', Validators.required] });
  async start() {
    if (this.loading()) return;
    this.error.set('');
    if (this.form.controls.code.invalid) { this.form.controls.code.markAsTouched(); this.error.set('Mã người dùng phải gồm đúng 4 chữ số'); return; }
    if (this.form.invalid || this.dobIncomplete()) { this.form.markAllAsTouched(); this.error.set('Điền đầy đủ thông tin'); return; }
    if (this.form.controls.password.value !== this.form.controls.confirmPassword.value) { this.error.set('Mật khẩu xác nhận không khớp'); return; }
    this.loading.set(true);
    try { this.verification.set(await this.api.post<Verification>('/auth/register/start', this.form.getRawValue()));this.notices.success('Đã gửi mã xác minh đăng ký.'); }
    catch (error) { this.error.set(errorMessage(error)); } finally { this.loading.set(false); }
  }
  async complete() {
    if (this.loading()) return;
    if (this.form.controls.code.invalid) { this.form.controls.code.markAsTouched(); this.error.set('Mã người dùng phải gồm đúng 4 chữ số'); return; }
    this.loading.set(true); this.error.set('');
    try {
      const data = this.form.getRawValue();
      const result = await this.api.post<{ user: User }>('/auth/register', { ...data, dob: data.dob || null, verificationId: this.verification()!.verificationId });
      this.created.set(result.user);this.notices.success('Đã tạo tài khoản, mã '+result.user.code+'.'); this.form.controls.password.reset(); this.form.controls.confirmPassword.reset();
    } catch (error) { this.error.set(errorMessage(error)); } finally { this.loading.set(false); }
  }
}
