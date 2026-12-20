import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SuccessToastComponent } from './shared/success-toast.component';
@Component({ selector: 'app-root', standalone: true, imports: [RouterOutlet,SuccessToastComponent], template: '<router-outlet /><app-success-toast />' })
export class App {}
