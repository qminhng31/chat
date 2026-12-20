import {
    AfterViewInit,
    ChangeDetectorRef,
    Component,
    ElementRef,
    OnDestroy,
    ViewChild,
    inject
} from '@angular/core'
import { CommonModule } from '@angular/common'
import {
    AbstractControl,
    FormBuilder,
    ReactiveFormsModule,
    Validators
} from '@angular/forms'
import { Router, RouterLink } from '@angular/router'
import { AuthService } from '../services/auth.service'
import { finalize } from 'rxjs'
import { DobSelectComponent } from '../shared/components/util/dob-select/dob-select.component'
import { UserGender } from '../services/users.service'

type GenderOption = {
    value: UserGender
    label: string
}

@Component({
    standalone: true,
    imports: [CommonModule, ReactiveFormsModule, RouterLink, DobSelectComponent],
    templateUrl: './register.component.html',
})
export class RegisterComponent {
    private fb = inject(FormBuilder)
    private auth = inject(AuthService)
    private router = inject(Router)
    private cdr = inject(ChangeDetectorRef)

    loading = false
    formSubmitted = false
    successMsg = ''
    success = false
    err = ''
    showPassword = false
    showConfirmPassword = false
    confirmPasswordErr = false

    readonly genderOptions: GenderOption[] = [
        { value: 'MALE', label: 'Nam' },
        { value: 'FEMALE', label: 'Nữ' },
        { value: 'OTHER', label: 'Khác' },
    ]

    step: 1 | 2 | 3 = 1
    emailVerified = false
    phoneVerified = false
    otpErrEmail = ''
    otpErrPhone = ''
    otpOkEmail = ''
    otpOkPhone = ''
    otpErrCommon = ''

    otp = this.fb.group({
        emailCode: [''],
        phoneCode: [''],
    })

    form = this.fb.group({
        fullName: ['', Validators.required],
        email: ['', [Validators.required, Validators.email]],
        phone: ['', Validators.required],
        dob: ['', Validators.required],
        gender: ['', Validators.required],
        password: ['', Validators.required],
        confirmPassword: ['', Validators.required],
    }, {
        validators: this.passwordMatchValidator,
    })

    constructor() {
        this.form.controls.confirmPassword.valueChanges.subscribe(() => {
            this.confirmPasswordErr = false
            this.cdr.markForCheck()
        })

        this.form.controls.password.valueChanges.subscribe(() => {
            this.confirmPasswordErr = false
            this.cdr.markForCheck()
        })
    }

    onDobChange(value: string) {
        this.form.controls.dob.setValue(value)
        this.form.controls.dob.markAsTouched()
        this.form.controls.dob.updateValueAndValidity()
        this.cdr.markForCheck()
    }

    passwordMatchValidator(form: AbstractControl) {
        const password = form.get('password')?.value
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
        this.confirmPasswordErr = true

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

        this.auth.registerStart({
            email: (this.form.value.email || '').trim(),
            phone: (this.form.value.phone || '').trim(),
        })
            .pipe(finalize(() => {
                this.loading = false
                this.cdr.markForCheck()
            }))
            .subscribe({
                next: () => {
                    this.step = 2
                    this.emailVerified = false
                    this.phoneVerified = false

                    this.otp.patchValue({
                        emailCode: '',
                        phoneCode: '',
                    })

                    this.cdr.markForCheck()
                },
                error: (e) => {
                    const body = e?.error

                    if (body?.errors) {
                        this.applyBackendErrors(body.errors)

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

        const email = (this.form.value.email || '').trim()
        const phone = (this.form.value.phone || '').trim()
        const code = (this.otp.value.emailCode || '').trim()

        this.otpErrEmail = ''
        this.otpOkEmail = ''
        this.otpErrCommon = ''

        if (!code) {
            this.otpErrEmail = 'Vui lòng nhập OTP'
            this.cdr.markForCheck()
            return
        }

        this.loading = true
        this.cdr.markForCheck()

        this.auth.registerVerify({ email, phone, channel: 'EMAIL', code })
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

        const email = (this.form.value.email || '').trim()
        const phone = (this.form.value.phone || '').trim()
        const code = (this.otp.value.phoneCode || '').trim()

        this.otpErrPhone = ''
        this.otpOkPhone = ''
        this.otpErrCommon = ''

        if (!code) {
            this.otpErrPhone = 'Vui lòng nhập OTP'
            this.cdr.markForCheck()
            return
        }

        this.loading = true
        this.cdr.markForCheck()

        this.auth.registerVerify({ email, phone, channel: 'PHONE', code })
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

    completeRegister() {
        if (!(this.emailVerified && this.phoneVerified)) return
        if (this.loading) return

        this.loading = true
        this.otpErrCommon = ''
        this.err = ''
        this.cdr.markForCheck()

        this.auth.register(this.form.getRawValue() as any)
            .pipe(finalize(() => {
                this.loading = false
                this.cdr.markForCheck()
            }))
            .subscribe({
                next: () => {
                    this.step = 3
                    this.success = true
                    this.successMsg = 'Tạo tài khoản thành công'

                    this.cdr.markForCheck()
                },
                error: (e) => {
                    this.otpErrCommon = e?.error?.message || 'Không thể tạo tài khoản, vui lòng thử lại sau'
                    this.applyBackendErrors(e?.error?.errors)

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
    }

    backToStep1() {
        this.step = 1
        this.clearOtpMsgs()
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

    private clearBackendErrors() {
        for (const key of ['fullName', 'email', 'phone', 'dob', 'gender', 'password', 'confirmPassword']) {
            const c = this.form.get(key)
            if (!c?.errors) continue

            if (c.errors['backend']) {
                const { backend, ...rest } = c.errors
                c.setErrors(Object.keys(rest).length ? rest : null)
            }
        }
    }
}
