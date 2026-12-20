import { ClearableFieldComponent } from '../../../../ui/clearable-field.component';
import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { AuthLayoutComponent } from '../shared/auth-layout.component';
import { errorMessage } from '../core/api.service';

@Component({
  standalone: true, imports: [ClearableFieldComponent,ReactiveFormsModule, RouterLink, AuthLayoutComponent],
  template: `
    <app-auth-layout title="Đăng nhập">
      @if(error()){<div class="alert error" role="alert">{{error()}}</div>}
      <form class="mt-4 space-y-3" [formGroup]="form" (ngSubmit)="submit()">
        <div><label class="sr-only" for="identifier">Mã người dùng / số điện thoại / email</label><app-clearable-field><input id="identifier" formControlName="identifier" autocomplete="username" placeholder="Mã người dùng / số điện thoại / email" class="mt-1 w-full rounded-md border border-hairline  px-3 py-2 transition hover:bg-canvas-soft"></app-clearable-field></div>
        <div><label class="sr-only" for="password">Mật khẩu</label><div class="relative"><app-clearable-field trailing-action><input id="password" formControlName="password" [type]="showPassword()?'text':'password'" autocomplete="current-password" placeholder="Mật khẩu" class="mt-1 w-full rounded-md border border-hairline  px-3 py-2 pr-11 transition hover:bg-canvas-soft"></app-clearable-field><button type="button" class="absolute inset-y-0 right-3 flex items-center text-ink hover:text-ink" (click)="showPassword.set(!showPassword())" [attr.aria-label]="showPassword()?'Ẩn mật khẩu':'Hiện mật khẩu'"><i class="fa-regular" [class]="showPassword()?'fa-eye-slash':'fa-eye'" aria-hidden="true"></i></button></div><div class="mt-2 text-right"><a routerLink="/forgot-password" class="text-link hover:underline">Quên mật khẩu?</a></div></div>
        <button type="submit" class="w-full rounded-lg py-2 bg-primary text-white disabled:opacity-50" [disabled]="loading()">{{loading()?'Đang xử lý...':'Đăng nhập'}}</button>
      </form>
      @if(auth.config().allowSignup){<div class="mt-4">Chưa có tài khoản? <a routerLink="/register" class="text-link hover:underline">Tạo tài khoản mới</a></div>}
    </app-auth-layout>`,
})
export class LoginComponent {
  readonly auth = inject(AuthService);
  private fb = inject(FormBuilder); private router = inject(Router); private route = inject(ActivatedRoute);
  readonly loading = signal(false); readonly error = signal(''); readonly showPassword = signal(false);
  form = this.fb.nonNullable.group({ identifier: ['', Validators.required], password: ['', Validators.required] });
  async submit() {
    if (this.loading()) return;
    if (this.form.invalid) { this.form.markAllAsTouched(); this.error.set('Vui lòng nhập thông tin đăng nhập và mật khẩu'); return; }
    this.loading.set(true); this.error.set('');
    try {
      await this.auth.login(this.form.getRawValue());
      const target = this.route.snapshot.queryParamMap.get('returnUrl');
      await this.router.navigateByUrl(target?.startsWith('/') && !target.startsWith('//') ? target : '/dashboard');
    } catch (error) { this.error.set(errorMessage(error)); }
    finally { this.loading.set(false); }
  }
}
