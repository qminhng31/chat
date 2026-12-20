import { Directive, ElementRef, HostListener } from '@angular/core';

@Directive({
  selector: '[autoSelectOnFirstClick]',
  standalone: true,
})
export class AutoSelectOnFirstClickDirective {
  private selectedOnce = false;

  constructor(private el: ElementRef<HTMLInputElement>) {}

  @HostListener('focus')
  onFocus() {
    // chỉ select lần đầu
    if (!this.selectedOnce) {
      this.selectedOnce = true;

      // delay 0 để chạy sau khi browser set caret theo click
      setTimeout(() => {
        try {
          this.el.nativeElement.select();
        } catch {}
      }, 0);
    }
  }

  // tránh trường hợp click làm caret nhảy và huỷ selection
  @HostListener('mouseup', ['$event'])
  onMouseUp(e: MouseEvent) {
    if (!this.selectedOnce) return;
  }
}