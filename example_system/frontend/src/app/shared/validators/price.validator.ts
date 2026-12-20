import { AbstractControl, ValidationErrors } from '@angular/forms';

export function priceValidator(
  control: AbstractControl
): ValidationErrors | null {
  const raw = control.value;

  if (raw === null || raw === undefined || raw === '') {
    return null; // để Validators.required xử lý
  }

  // xử lý "1.200.000"
  const n = Number(String(raw).replace(/\./g, '').replace(/[^\d]/g, ''));

  if (!Number.isFinite(n) || n < 0) {
    return { priceNotPositive: true };
  }

  return null;
}