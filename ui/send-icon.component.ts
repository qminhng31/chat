import { Component } from '@angular/core';

@Component({
  selector: 'app-send-icon',
  standalone: true,
  template: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m22 2-7 20-4-9-9-4 20-7Z"/><path d="M22 2 11 13"/></svg>`,
  styles: [':host{display:inline-flex;align-items:center;justify-content:center}svg{display:block}'],
})
export class SendIconComponent {}
