import { ChangeDetectorRef, Component, OnDestroy, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  FormBuilder,
  ReactiveFormsModule,
  Validators
} from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { AuthService } from '../services/auth.service';

@Component({
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink],
  templateUrl: './login.component.html',
})
export class LoginComponent implements OnInit, OnDestroy {
  private fb = inject(FormBuilder);
  private auth = inject(AuthService);
  private router = inject(Router);
  private cdr = inject(ChangeDetectorRef);

  private formSub?: Subscription;

  loading = false;
  showPassword = false;
  formSubmitted = false;

  form = this.fb.group({
    identifier: ['', Validators.required],
    password: ['', Validators.required],
  });

  ngOnInit() {
    this.formSub = this.form.valueChanges.subscribe(() => {
      if (this.loading) return;

      const identifier = this.form.controls.identifier;
      const password = this.form.controls.password;

      if (identifier.errors?.['backend']) {
        const { backend, ...rest } = identifier.errors;
        identifier.setErrors(Object.keys(rest).length ? rest : null);
      }

      if (password.errors?.['backend']) {
        const { backend, ...rest } = password.errors;
        password.setErrors(Object.keys(rest).length ? rest : null);
      }
    });
  }

  ngOnDestroy() {
    this.formSub?.unsubscribe();
  }

  submit() {
    this.formSubmitted = true;

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.loading = true;

    this.auth.login(this.form.getRawValue() as any).subscribe({
      next: (res) => {
        this.loading = false;

        const role = res?.user?.role;

        if (role === 'ADMIN') {
          this.router.navigateByUrl('/admin/listings');
          return;
        }

        this.router.navigateByUrl('/listings');
      },
      error: (e) => {
        this.loading = false;
        this.applyBackendErrors(e?.error?.errors);
        this.cdr.markForCheck();
      }
    });
  }

  private applyBackendErrors(errors?: Record<string, string>) {
    if (!errors) return;

    for (const key of Object.keys(errors)) {
      const control = this.form.get(key);
      if (control) {
        control.setErrors({
          ...(control.errors || {}),
          backend: errors[key],
        });
        control.markAsTouched();
      }
    }
  }
}