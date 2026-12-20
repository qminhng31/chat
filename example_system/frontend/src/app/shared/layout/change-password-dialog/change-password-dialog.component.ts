import { CommonModule } from "@angular/common"
import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  inject,
} from "@angular/core"
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from "@angular/forms"

export type ChangePasswordPayload = {
  currentPassword: string
  newPassword: string
}

export type ChangePasswordFieldErrors = Partial<Record<keyof ChangePasswordPayload | "confirmPassword", string>>

@Component({
  standalone: true,
  selector: "app-change-password-dialog",
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: "./change-password-dialog.component.html",
})
export class ChangePasswordDialogComponent implements OnChanges {
  @Input() saving = false
  @Input() submitError: string | null = null
  @Input() submitErrors: ChangePasswordFieldErrors | null = null

  @Output() close = new EventEmitter<void>()
  @Output() save = new EventEmitter<ChangePasswordPayload>()

  private fb = inject(FormBuilder)

  formSubmitted = false
  localError: string | null = null
  suppressSubmitError = false
  showCurrentPassword = false
  showNewPassword = false
  showConfirmPassword = false

  form = this.fb.group(
    {
      currentPassword: ["", Validators.required],
      newPassword: ["", Validators.required],
      confirmPassword: ["", Validators.required],
    },
    { validators: this.passwordsMatch }
  )

  constructor() {
    this.form.valueChanges.subscribe(() => {
      if (this.saving) return

      this.localError = null
      this.suppressSubmitError = true
      this.clearBackendErrors()
    })
  }

  ngOnChanges(changes: SimpleChanges) {
    const savingChange = changes["saving"]

    if (changes["submitErrors"]?.currentValue) {
      this.applyBackendErrors(changes["submitErrors"].currentValue)
    }

    if (
      savingChange &&
      savingChange.previousValue === true &&
      savingChange.currentValue === false &&
      this.formSubmitted &&
      !this.submitError
    ) {
      this.resetForm()
    }
  }

  get displayedError(): string | null {
    return this.localError || (this.suppressSubmitError ? null : this.submitError)
  }

  onClose() {
    if (this.saving) return

    this.resetForm()
    this.close.emit()
  }

  onSave() {
    this.formSubmitted = true
    this.localError = null
    this.suppressSubmitError = false
    this.clearBackendErrors()

    if (this.form.invalid) {
      this.form.markAllAsTouched()
      return
    }

    const { currentPassword, newPassword } = this.form.getRawValue()
    this.save.emit({
      currentPassword: currentPassword ?? "",
      newPassword: newPassword ?? "",
    })
  }

  toggleCurrentPassword() {
    this.showCurrentPassword = !this.showCurrentPassword
  }

  toggleNewPassword() {
    this.showNewPassword = !this.showNewPassword
  }

  toggleConfirmPassword() {
    this.showConfirmPassword = !this.showConfirmPassword
  }

  private passwordsMatch(control: AbstractControl): ValidationErrors | null {
    const newPassword = control.get("newPassword")?.value
    const confirmPassword = control.get("confirmPassword")?.value

    if (!newPassword || !confirmPassword) return null

    return newPassword === confirmPassword ? null : { passwordMismatch: true }
  }

  private resetForm() {
    this.formSubmitted = false
    this.localError = null
    this.suppressSubmitError = false
    this.showCurrentPassword = false
    this.showNewPassword = false
    this.showConfirmPassword = false
    this.form.reset()
    this.clearBackendErrors()
  }

  private clearBackendErrors() {
    for (const control of Object.values(this.form.controls)) {
      if (!control.errors?.["backend"]) continue

      const { backend, ...rest } = control.errors
      control.setErrors(Object.keys(rest).length ? rest : null)
    }
  }

  private applyBackendErrors(errors: ChangePasswordFieldErrors) {
    for (const key of Object.keys(errors) as Array<keyof ChangePasswordFieldErrors>) {
      const control = this.form.get(key)
      const message = errors[key]

      if (!control || !message) continue

      control.setErrors({
        ...(control.errors || {}),
        backend: message,
      })
      control.markAsTouched()
    }
  }
}
