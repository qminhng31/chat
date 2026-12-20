import { Component, Input } from '@angular/core';
@Component({
  standalone: true, selector: 'app-auth-layout',
  template: `<main class="auth-page"><div class="auth-center"><section class="auth-card"><h1>{{title}}</h1><ng-content/></section></div></main>`,
})
export class AuthLayoutComponent { @Input() title = ''; }
