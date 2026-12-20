import { Component } from '@angular/core';

@Component({
  selector: 'app-clearable-field',
  standalone: true,
  template: `<ng-content />`,
  styles: [`
    :host{display:block;position:relative;flex:1;min-width:0;width:100%}
  `],
})
export class ClearableFieldComponent {}
