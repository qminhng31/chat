import {
  Directive,
  ElementRef,
  HostListener,
  forwardRef
} from '@angular/core';
import {
  ControlValueAccessor,
  NG_VALUE_ACCESSOR
} from '@angular/forms';

@Directive({
  selector: '[numberSeparator]',
  standalone: true,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => NumberSeparatorDirective),
      multi: true,
    },
  ],
})
export class NumberSeparatorDirective implements ControlValueAccessor {
  private onChange: (value: number | null) => void = () => {};
  private onTouched: () => void = () => {};

  constructor(private el: ElementRef<HTMLInputElement>) {}

  // ===== utils =====
  private format(n: string): string {
    return n.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  private clean(v: string): string {
    return v.replace(/\D/g, '');
  }

  // ===== ControlValueAccessor =====
  writeValue(value: number | null): void {
    const input = this.el.nativeElement;
    if (value === null || value === undefined) {
      input.value = '';
      return;
    }
    input.value = this.format(String(value));
  }

  registerOnChange(fn: any): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: any): void {
    this.onTouched = fn;
  }

  setDisabledState(isDisabled: boolean): void {
    this.el.nativeElement.disabled = isDisabled;
  }

  // ===== events =====
  @HostListener('input')
  onInput(): void {
    const input = this.el.nativeElement;

    const raw = this.clean(input.value);
    const caret = input.selectionStart ?? raw.length;

    // số lượng ký tự số trước caret
    const digitsBeforeCaret = this.clean(
      input.value.slice(0, caret)
    ).length;

    if (!raw) {
      input.value = '';
      this.onChange(null);
      return;
    }

    const formatted = this.format(raw);
    input.value = formatted;

    // khôi phục caret
    let pos = 0;
    let digitCount = 0;
    while (pos < formatted.length && digitCount < digitsBeforeCaret) {
      if (/\d/.test(formatted[pos])) digitCount++;
      pos++;
    }
    input.setSelectionRange(pos, pos);

    // emit number sạch
    this.onChange(Number(raw));
  }

  @HostListener('blur')
  onBlur(): void {
    this.onTouched();
  }
}