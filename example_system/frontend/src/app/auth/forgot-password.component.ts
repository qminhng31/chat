import { ChangeDetectorRef, Component, inject } from '@angular/core'
import { CommonModule } from '@angular/common'
import {
    AbstractControl,
    FormBuilder,
    ReactiveFormsModule,
    Validators
} from '@angular/forms'
import { Router, RouterLink } from '@angular/router'
import { finalize } from 'rxjs'
import { AuthService } from '../services/auth.service'

@Component({
    standalone: true,
    imports: [CommonModule, ReactiveFormsModule, RouterLink],
    templateUrl: './forgot-password.component.html',
})
export class ForgotPasswordComponent {
    private fb = inject(FormBuilder)
    private auth = inject(AuthService)
    private router = inject(Router)
    private cdr = inject(ChangeDetectorRef)

    loading = false
    err = ''
    success = false
    successMsg = ''
    formSubmitted = false
    resetFormSubmitted = false
    showPassword = false
    showConfirmPassword = false
    confirmPasswordErr = false

    step: 1 | 2 | 3 | 4 = 1

    emailVerified = false
    phoneVerified = false

    otpErrEmail = ''
    otpErrPhone = ''
    otpOkEmail = ''
    otpOkPhone = ''
    otpErrCommon = ''

    resetSessionId = ''

    otp = this.fb.group({
        emailCode: [''],
        phoneCode: [''],
    })

    form = this.fb.group({
        fullName: ['', Validators.required],
        email: ['', [Validators.required, Validators.email]],
        phone: ['', Validators.required],
    })

    resetForm = this.fb.group({
        newPassword: ['', [Validators.required]],
        confirmPassword: ['', Validators.required],
    }, {
        validators: this.passwordMatchValidator,
    })

    constructor() {
        this.resetForm.controls.confirmPassword.valueChanges.subscribe(() => {
            this.confirmPasswordErr = false
            this.cdr.markForCheck()
        })

        this.resetForm.controls.newPassword.valueChanges.subscribe(() => {
            this.confirmPasswordErr = false
            this.cdr.markForCheck()
        })
    }

    passwordMatchValidator(form: AbstractControl) {
        const password = form.get('newPassword')?.value
        const confirm = form.get('confirmPassword')?.value

        if (!password || !confirm) return null
        return password === confirm ? null : { passwordMismatch: true }
    }

    togglePassword() {
        this.showPassword = !this.showPassword
        this.cdr.markForCheck()
    }

    toggleConfirmPassword() {
        this.showConfirmPassword = !this.showConfirmPassword
        this.cdr.markForCheck()
    }

    submit() {
        if (this.loading) return

        this.formSubmitted = true

        if (this.form.invalid) {
            this.form.markAllAsTouched()
            this.cdr.markForCheck()
            return
        }

        this.err = ''
        this.clearOtpMsgs()
        this.clearBackendErrors()

        this.loading = true
        this.cdr.markForCheck()

        const fullName = (this.form.value.fullName || '').trim()
        const email = (this.form.value.email || '').trim()
        const phone = (this.form.value.phone || '').trim()

        this.auth.forgotStart({ fullName, email, phone })
            .pipe(finalize(() => {
                this.loading = false
                this.cdr.markForCheck()
            }))
            .subscribe({
                next: (r: any) => {
                    this.resetSessionId = r?.resetSessionId || ''
                    this.step = 2

                    this.emailVerified = false
                    this.phoneVerified = false

                    this.otp.patchValue({ emailCode: '', phoneCode: '' })
                    this.cdr.markForCheck()
                },
                error: (e) => {
                    const body = e?.error

                    if (body?.errors) {
                        this.applyBackendErrors(body.errors)
                        this.form.controls.fullName.markAsTouched()
                        this.form.controls.email.markAsTouched()
                        this.form.controls.phone.markAsTouched()
                        this.err = ''
                    } else {
                        this.err = body?.message || 'Không thể gửi OTP, vui lòng thử lại'
                    }

                    this.step = 1
                    this.cdr.markForCheck()
                }
            })
    }

    verifyEmail() {
        if (this.loading) return

        const code = (this.otp.value.emailCode || '').trim()
        this.otpErrEmail = ''
        this.otpOkEmail = ''
        this.otpErrCommon = ''

        if (!this.resetSessionId) {
            this.otpErrCommon = 'Thiếu resetSessionId, vui lòng yêu cầu gửi OTP lại'
            this.cdr.markForCheck()
            return
        }

        if (!code) {
            this.otpErrEmail = 'Vui lòng nhập OTP'
            this.cdr.markForCheck()
            return
        }

        this.loading = true
        this.cdr.markForCheck()

        this.auth.forgotVerify({
            resetSessionId: this.resetSessionId,
            channel: 'EMAIL',
            code,
        })
            .pipe(finalize(() => {
                this.loading = false
                this.cdr.markForCheck()
            }))
            .subscribe({
                next: (r: any) => {
                    this.emailVerified = !!r?.emailVerified
                    this.phoneVerified = !!r?.phoneVerified

                    if (this.emailVerified) {
                        this.otpOkEmail = 'Xác minh Email thành công'
                        this.otpErrEmail = ''
                    }

                    this.cdr.markForCheck()
                },
                error: (e) => {
                    this.otpErrEmail =
                        e?.error?.errors?.code ||
                        e?.error?.message ||
                        'OTP không đúng'

                    this.cdr.markForCheck()
                }
            })
    }

    verifyPhone() {
        if (this.loading) return

        const code = (this.otp.value.phoneCode || '').trim()
        this.otpErrPhone = ''
        this.otpOkPhone = ''
        this.otpErrCommon = ''

        if (!this.resetSessionId) {
            this.otpErrCommon = 'Thiếu resetSessionId, vui lòng yêu cầu gửi OTP lại'
            this.cdr.markForCheck()
            return
        }

        if (!code) {
            this.otpErrPhone = 'Vui lòng nhập OTP'
            this.cdr.markForCheck()
            return
        }

        this.loading = true
        this.cdr.markForCheck()

        this.auth.forgotVerify({
            resetSessionId: this.resetSessionId,
            channel: 'PHONE',
            code,
        })
            .pipe(finalize(() => {
                this.loading = false
                this.cdr.markForCheck()
            }))
            .subscribe({
                next: (r: any) => {
                    this.emailVerified = !!r?.emailVerified
                    this.phoneVerified = !!r?.phoneVerified

                    if (this.phoneVerified) {
                        this.otpOkPhone = 'Xác minh SĐT thành công'
                        this.otpErrPhone = ''
                    }

                    this.cdr.markForCheck()
                },
                error: (e) => {
                    this.otpErrPhone =
                        e?.error?.errors?.code ||
                        e?.error?.message ||
                        'OTP không đúng'

                    this.cdr.markForCheck()
                }
            })
    }

    resetPassword() {
        if (!(this.emailVerified && this.phoneVerified)) return

        this.otpErrCommon = ''
        this.err = ''
        this.step = 3

        this.clearResetBackendErrors()
        this.resetForm.patchValue({ newPassword: '', confirmPassword: '' })
        this.resetForm.markAsUntouched()
        this.resetFormSubmitted = false
        this.confirmPasswordErr = false

        this.cdr.markForCheck()
    }

    completeResetPassword() {
        if (this.loading) return

        this.resetFormSubmitted = true
        this.confirmPasswordErr = true

        if (!this.resetSessionId) {
            this.err = 'Thiếu resetSessionId, vui lòng thực hiện lại'
            this.cdr.markForCheck()
            return
        }

        this.clearResetBackendErrors()

        if (this.resetForm.invalid) {
            this.resetForm.markAllAsTouched()
            this.cdr.markForCheck()
            return
        }

        this.err = ''
        this.loading = true
        this.cdr.markForCheck()

        const newPassword = (this.resetForm.value.newPassword || '').trim()

        this.auth.forgotReset({
            resetSessionId: this.resetSessionId,
            newPassword,
        })
            .pipe(finalize(() => {
                this.loading = false
                this.cdr.markForCheck()
            }))
            .subscribe({
                next: () => {
                    this.step = 4
                    this.success = true
                    this.successMsg = 'Đặt lại mật khẩu thành công'
                    this.cdr.markForCheck()
                },
                error: (e) => {
                    const body = e?.error

                    if (body?.errors) {
                        this.applyResetBackendErrors(body.errors)
                        this.err = ''
                    } else {
                        this.err = body?.message || 'Không thể đặt lại mật khẩu, vui lòng thử lại sau'
                    }

                    this.cdr.markForCheck()
                }
            })
    }

    clearOtpMsgs() {
        this.otpErrEmail = ''
        this.otpErrPhone = ''
        this.otpOkEmail = ''
        this.otpOkPhone = ''
        this.otpErrCommon = ''
        this.cdr.markForCheck()
    }

    backToStep1() {
        this.step = 1
        this.clearOtpMsgs()
        this.err = ''
        this.cdr.markForCheck()
    }

    backToStep2() {
        this.step = 2
        this.err = ''
        this.confirmPasswordErr = false
        this.cdr.markForCheck()
    }

    goLogin() {
        this.router.navigateByUrl('/login')
    }

    private applyBackendErrors(errors?: Record<string, string>) {
        if (!errors) return

        for (const key of Object.keys(errors)) {
            const control = this.form.get(key)
            if (control) {
                control.setErrors({ ...(control.errors || {}), backend: errors[key] })
                control.markAsTouched()
            }
        }

        this.cdr.markForCheck()
    }

    private applyResetBackendErrors(errors?: Record<string, string>) {
        if (!errors) return

        for (const key of Object.keys(errors)) {
            const control = this.resetForm.get(key)
            if (control) {
                control.setErrors({ ...(control.errors || {}), backend: errors[key] })
                control.markAsTouched()
            }
        }

        this.cdr.markForCheck()
    }

    private clearBackendErrors() {
        for (const key of ['fullName', 'email', 'phone']) {
            const c = this.form.get(key)
            if (!c?.errors) continue

            if (c.errors['backend']) {
                const { backend, ...rest } = c.errors
                c.setErrors(Object.keys(rest).length ? rest : null)
            }
        }

        this.cdr.markForCheck()
    }

    private clearResetBackendErrors() {
        for (const key of ['newPassword', 'confirmPassword']) {
            const c = this.resetForm.get(key)
            if (!c?.errors) continue

            if (c.errors['backend']) {
                const { backend, ...rest } = c.errors
                c.setErrors(Object.keys(rest).length ? rest : null)
            }
        }

        this.cdr.markForCheck()
    }
}
