import { CommonModule } from "@angular/common"
import {
  Component,
  DestroyRef,
  EventEmitter,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  inject,
} from "@angular/core"
import { FormBuilder, ReactiveFormsModule, Validators } from "@angular/forms"
import { takeUntilDestroyed } from "@angular/core/rxjs-interop"
import { finalize } from "rxjs"
import { DobSelectComponent } from "../../components/util/dob-select/dob-select.component"
import {
  StartProfileUpdateVerificationRes,
  UpdateUserInfoPayload,
  UserGender,
  UserProfile,
  UserService,
} from "../../../services/users.service"

type GenderOption = {
  value: UserGender
  label: string
}

@Component({
  standalone: true,
  selector: "app-profile-info-dialog",
  imports: [CommonModule, ReactiveFormsModule, DobSelectComponent],
  templateUrl: "./profile-info-dialog.component.html",
})
export class ProfileInfoDialogComponent implements OnChanges {
  @Input() user: UserProfile | null = null
  @Input() saving = false
  @Input() submitError: string | null = null

  @Output() close = new EventEmitter<void>()
  @Output() save = new EventEmitter<UpdateUserInfoPayload>()

  private fb = inject(FormBuilder)
  private destroyRef = inject(DestroyRef)
  private userService = inject(UserService)

  editMode = false
  editSubmitted = false
  localError: string | null = null
  verifyingContacts = false
  verificationLoading = false
  pendingPayload: UpdateUserInfoPayload | null = null
  verificationSessionId = ""
  pendingEmail = ""
  pendingPhone = ""
  emailNeedsVerification = false
  phoneNeedsVerification = false
  emailVerified = false
  phoneVerified = false
  otpErrEmail = ""
  otpErrPhone = ""
  otpOkEmail = ""
  otpOkPhone = ""
  otpErrCommon = ""
  saveRequested = false
  suppressSubmitError = false

  readonly genderOptions: GenderOption[] = [
    { value: "MALE", label: "Nam" },
    { value: "FEMALE", label: "Nữ" },
    { value: "OTHER", label: "Khác" },
  ]

  form = this.fb.group({
    fullName: ["", Validators.required],
    email: ["", [Validators.required, Validators.email]],
    phone: ["", Validators.required],
    dob: ["", Validators.required],
    gender: ["", Validators.required],
  })

  otp = this.fb.group({
    emailCode: [""],
    phoneCode: [""],
  })

  constructor() {
    for (const key of ["fullName", "email", "phone", "dob", "gender"] as const) {
      this.form.controls[key].valueChanges
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => {
          this.clearBackendError(key)
          this.localError = null
          this.suppressSubmitError = true
        })
    }

    this.otp.controls.emailCode.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.otpErrEmail = ""
        this.otpOkEmail = ""
        this.otpErrCommon = ""
      })

    this.otp.controls.phoneCode.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.otpErrPhone = ""
        this.otpOkPhone = ""
        this.otpErrCommon = ""
      })
  }

  ngOnChanges(changes: SimpleChanges) {
    if (changes["user"]?.currentValue && !this.editMode) {
      this.syncForm()
    }

    const savingChange = changes["saving"]
    if (
      savingChange &&
      savingChange.previousValue === true &&
      savingChange.currentValue === false &&
      this.saveRequested
    ) {
      this.saveRequested = false

      if (!this.submitError) {
        this.close.emit()
      }
    }
  }

  get displayedError(): string | null {
    return this.localError || (this.suppressSubmitError ? null : this.submitError)
  }

  get genderLabel(): string {
    const gender = this.user?.gender
    return this.genderOptions.find((item) => item.value === gender)?.label ?? "Chưa cập nhật"
  }

  get dobLabel(): string {
    return this.normalizeDob(this.user?.dob) || "Chưa cập nhật"
  }

  get phoneLabel(): string {
    return this.normalizePhone(this.user?.phone) || "Chưa cập nhật"
  }

  get hasChanges(): boolean {
    return !!this.buildChangedPayload()
  }

  get hasContactChanges(): boolean {
    const payload = this.buildChangedPayload()
    return !!payload && ("email" in payload || "phone" in payload)
  }

  get canSubmitVerifiedUpdate(): boolean {
    return (!this.emailNeedsVerification || this.emailVerified) &&
      (!this.phoneNeedsVerification || this.phoneVerified)
  }

  startEdit() {
    this.editMode = true
    this.editSubmitted = false
    this.clearVisibleErrors()
    this.suppressSubmitError = false
    this.clearBackendErrors()
    this.resetVerificationState()
    this.syncForm()
  }

  cancelEdit() {
    this.editMode = false
    this.editSubmitted = false
    this.clearVisibleErrors()
    this.suppressSubmitError = true
    this.clearBackendErrors()
    this.resetVerificationState()
    this.syncForm()
  }

  onClose() {
    if (this.saving || this.verificationLoading) return
    this.close.emit()
  }

  onSave() {
    if (!this.user || this.saving) return

    this.editSubmitted = true
    this.clearVisibleErrors()
    this.clearBackendErrors()

    if (this.form.invalid) {
      this.form.markAllAsTouched()
      return
    }

    const payload = this.buildChangedPayload()
    if (!payload) {
      this.localError = "Chưa có thay đổi"
      return
    }

    const newContacts = this.getNewContactValues()
    const currentEmail = (this.user.email ?? "").trim()
    const currentPhone = this.normalizePhone(this.user.phone)

    const requestedEmailVerification = newContacts.email !== currentEmail
    const requestedPhoneVerification = newContacts.phone !== currentPhone

    this.emailNeedsVerification = requestedEmailVerification
    this.phoneNeedsVerification = requestedPhoneVerification

    if (!this.emailNeedsVerification && !this.phoneNeedsVerification) {
      this.suppressSubmitError = false
      this.saveRequested = true
      this.save.emit(payload)
      return
    }

    this.pendingPayload = payload
    this.pendingEmail = newContacts.email
    this.pendingPhone = newContacts.phone
    this.emailVerified = !this.emailNeedsVerification
    this.phoneVerified = !this.phoneNeedsVerification
    this.otp.patchValue({ emailCode: "", phoneCode: "" })
    this.clearOtpMessages()

    this.verificationLoading = true
    this.userService.startProfileUpdateVerification({
      email: this.emailNeedsVerification ? this.pendingEmail : undefined,
      phone: this.phoneNeedsVerification ? this.pendingPhone : undefined,
    })
      .pipe(finalize(() => {
        this.verificationLoading = false
      }))
      .subscribe({
        next: (res: StartProfileUpdateVerificationRes) => {
          this.verificationSessionId = res.verificationSessionId
          this.emailNeedsVerification = !!res.emailRequired
          this.phoneNeedsVerification = !!res.phoneRequired
          this.emailVerified = !this.emailNeedsVerification
          this.phoneVerified = !this.phoneNeedsVerification
          this.verifyingContacts = true
        },
        error: (e) => {
          const body = e?.error

          if (body?.errors) {
            this.applyBackendErrors(body.errors)
            this.localError = null
          } else {
            this.localError = body?.message || "Không thể gửi OTP xác minh"
          }

          this.pendingPayload = null
        }
      })
  }

  verifyEmail() {
    if (!this.emailNeedsVerification || this.verificationLoading) return

    const code = (this.otp.value.emailCode || "").trim()
    this.otpErrEmail = ""
    this.otpOkEmail = ""
    this.otpErrCommon = ""

    if (!code) {
      this.otpErrEmail = "Vui lòng nhập OTP"
      return
    }

    if (!this.verificationSessionId) {
      this.otpErrCommon = "Thiếu phiên xác minh, vui lòng thử lại"
      return
    }

    this.verificationLoading = true
    this.userService.verifyProfileUpdate({
      verificationSessionId: this.verificationSessionId,
      channel: "EMAIL",
      code,
    })
      .pipe(finalize(() => {
        this.verificationLoading = false
      }))
      .subscribe({
        next: () => {
          this.emailVerified = true
          this.otpOkEmail = "Xác minh Email thành công"
          this.otpErrEmail = ""
        },
        error: (e) => {
          this.otpErrEmail =
            e?.error?.errors?.code ||
            e?.error?.message ||
            "OTP không đúng"
        }
      })
  }

  verifyPhone() {
    if (!this.phoneNeedsVerification || this.verificationLoading) return

    const code = (this.otp.value.phoneCode || "").trim()
    this.otpErrPhone = ""
    this.otpOkPhone = ""
    this.otpErrCommon = ""

    if (!code) {
      this.otpErrPhone = "Vui lòng nhập OTP"
      return
    }

    if (!this.verificationSessionId) {
      this.otpErrCommon = "Thiếu phiên xác minh, vui lòng thử lại"
      return
    }

    this.verificationLoading = true
    this.userService.verifyProfileUpdate({
      verificationSessionId: this.verificationSessionId,
      channel: "PHONE",
      code,
    })
      .pipe(finalize(() => {
        this.verificationLoading = false
      }))
      .subscribe({
        next: () => {
          this.phoneVerified = true
          this.otpOkPhone = "Xác minh SĐT thành công"
          this.otpErrPhone = ""
        },
        error: (e) => {
          this.otpErrPhone =
            e?.error?.errors?.code ||
            e?.error?.message ||
            "OTP không đúng"
        }
      })
  }

  submitVerifiedUpdate() {
    if (!this.pendingPayload || this.saving || this.verificationLoading || !this.canSubmitVerifiedUpdate) {
      return
    }

    if (!this.verificationSessionId) {
      this.otpErrCommon = "Thiếu phiên xác minh, vui lòng thử lại"
      return
    }

    this.clearVisibleErrors()
    this.suppressSubmitError = false
    this.saveRequested = true
    this.save.emit({
      ...this.pendingPayload,
      verificationSessionId: this.verificationSessionId,
    })
  }

  onDobChange(value: string) {
    this.form.controls.dob.setValue(value)
    this.form.controls.dob.markAsTouched()
    this.form.controls.dob.updateValueAndValidity()
  }

  backToEdit() {
    if (this.verificationLoading) return
    this.verifyingContacts = false
    this.clearVisibleErrors()
    this.suppressSubmitError = true
    this.clearBackendErrors()
    this.pendingPayload = null
    this.verificationSessionId = ""
    this.clearOtpMessages()
  }

  private syncForm() {
    if (!this.user) return

    this.form.patchValue({
      fullName: this.user.fullName ?? "",
      email: this.user.email ?? "",
      phone: this.normalizePhone(this.user.phone),
      dob: this.normalizeDob(this.user.dob),
      gender: this.user.gender ?? "",
    })
  }

  private getNewContactValues(): { email: string; phone: string } {
    const raw = this.form.getRawValue()
    return {
      email: (raw.email ?? "").trim(),
      phone: this.normalizePhone(raw.phone),
    }
  }

  private buildChangedPayload(): UpdateUserInfoPayload | null {
    if (!this.user) return null

    const raw = this.form.getRawValue()
    const fullName = (raw.fullName ?? "").trim()
    const email = (raw.email ?? "").trim()
    const phone = this.normalizePhone(raw.phone)
    const dob = this.normalizeDob(raw.dob)
    const gender = raw.gender ? (raw.gender as UserGender) : null

    const current = {
      fullName: (this.user.fullName ?? "").trim(),
      email: (this.user.email ?? "").trim(),
      phone: this.normalizePhone(this.user.phone),
      dob: this.normalizeDob(this.user.dob),
      gender: this.user.gender ?? null,
    }

    const next = {
      fullName,
      email,
      phone,
      dob,
      gender,
    }

    const payload: UpdateUserInfoPayload = {}

    if (next.fullName !== current.fullName) {
      payload.fullName = next.fullName
    }

    if (next.email !== current.email) {
      payload.email = next.email
    }

    if (next.phone !== current.phone) {
      payload.phone = next.phone
    }

    if (next.dob !== current.dob) {
      payload.dob = next.dob || null
    }

    if (next.gender !== current.gender) {
      payload.gender = next.gender
    }

    return Object.keys(payload).length ? payload : null
  }

  private applyBackendErrors(errors?: Record<string, string>) {
    if (!errors) return

    for (const key of Object.keys(errors)) {
      if (key === "form" || key === "verificationSessionId") {
        this.localError = errors[key]
        continue
      }

      const controlKey = key === "full_name" ? "fullName" : key
      const control = this.form.get(controlKey)
      if (control) {
        control.setErrors({ ...(control.errors || {}), backend: errors[key] })
        continue
      }

      this.localError = errors[key]
    }
  }

  private clearBackendErrors() {
    for (const key of ["fullName", "email", "phone", "dob", "gender"] as const) {
      this.clearBackendError(key)
    }
  }

  private clearBackendError(key: "fullName" | "email" | "phone" | "dob" | "gender") {
    const control = this.form.controls[key]
    if (!control.errors?.["backend"]) return

    const { backend, ...rest } = control.errors
    control.setErrors(Object.keys(rest).length ? rest : null)
  }

  private clearOtpMessages() {
    this.otpErrEmail = ""
    this.otpErrPhone = ""
    this.otpOkEmail = ""
    this.otpOkPhone = ""
    this.otpErrCommon = ""
  }

  private resetVerificationState() {
    this.verifyingContacts = false
    this.verificationLoading = false
    this.saveRequested = false
    this.pendingPayload = null
    this.verificationSessionId = ""
    this.pendingEmail = ""
    this.pendingPhone = ""
    this.emailNeedsVerification = false
    this.phoneNeedsVerification = false
    this.emailVerified = false
    this.phoneVerified = false
    this.otp.patchValue({ emailCode: "", phoneCode: "" })
    this.clearOtpMessages()
  }

  private clearVisibleErrors() {
    this.localError = null
    this.otpErrCommon = ""
  }

  private normalizeDob(value: string | null | undefined): string {
    const normalized = (value ?? "").trim()
    if (!normalized) return ""
    return normalized.includes("T") ? normalized.slice(0, 10) : normalized
  }

  private normalizePhone(value: string | null | undefined): string {
    const normalized = (value ?? "").trim()
    if (!normalized) return ""

    if (normalized.startsWith("+84")) {
      const local = normalized.slice(3)
      return local ? `0${local}` : ""
    }

    if (normalized.startsWith("84")) {
      const local = normalized.slice(2)
      return local ? `0${local}` : ""
    }

    return normalized
  }
}
