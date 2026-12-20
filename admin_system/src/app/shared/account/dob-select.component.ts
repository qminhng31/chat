import { Component, EventEmitter, Input, OnChanges, Output } from '@angular/core';

@Component({selector:'app-dob-select',standalone:true,template:`<div class="dob-grid"><div class="dob-field"><select aria-label="Ngày sinh" [value]="day" [disabled]="disabled" (change)="choose('day',$event)"><option value="">Ngày</option>@for(item of days;track item){<option [value]="item" [selected]="day === item.toString()">{{item}}</option>}</select><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></div><div class="dob-field"><select aria-label="Tháng sinh" [value]="month" [disabled]="disabled" (change)="choose('month',$event)"><option value="">Tháng</option>@for(item of months;track item){<option [value]="item" [selected]="month === item.toString()">{{item}}</option>}</select><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></div><div class="dob-field"><select aria-label="Năm sinh" [value]="year" [disabled]="disabled" (change)="choose('year',$event)"><option value="">Năm</option>@for(item of years;track item){<option [value]="item" [selected]="year === item.toString()">{{item}}</option>}</select><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></div></div>`,styles:[`.dob-grid{display:grid;grid-template-columns:1fr 1fr 1.25fr;gap:12px}.dob-field{position:relative;min-width:0}select{appearance:none;width:100%;min-width:0;border:1px solid var(--ui-field-border);border-radius:6px;background:var(--ui-canvas);padding:12px 24px 12px 10px;color:var(--ui-ink);font-family:var(--ui-font);font-size:16px;line-height:1.4}.dob-field i{pointer-events:none;position:absolute;right:8px;top:50%;transform:translateY(-50%);font-size:10px;color:var(--ui-primary-pressed)}`]})
export class DobSelectComponent implements OnChanges{
  @Input()value='';@Input()disabled=false;
  @Output()valueChange=new EventEmitter<string>();@Output()incompleteChange=new EventEmitter<boolean>();
  day='';month='';year='';readonly months=Array.from({length:12},(_,i)=>i+1);
  readonly years=Array.from({length:121},(_,i)=>new Date().getFullYear()-i);
  get days(){return Array.from({length:this.month&&this.year?new Date(Number(this.year),Number(this.month),0).getDate():31},(_,i)=>i+1);}
  ngOnChanges(){if(this.value&&/^\d{4}-\d{2}-\d{2}$/.test(this.value)){const[y,m,d]=this.value.split('-');this.year=String(Number(y));this.month=String(Number(m));this.day=String(Number(d));}else if(!this.value&&!this.day&&!this.month&&!this.year){this.day='';this.month='';this.year='';}}
  choose(field:'day'|'month'|'year',event:Event){
    this[field]=(event.target as HTMLSelectElement).value;
    if(Number(this.day)>this.days.length)this.day='';
    const complete=!!(this.day&&this.month&&this.year);
    this.incompleteChange.emit(!!(this.day||this.month||this.year)&&!complete);
    this.valueChange.emit(complete?`${this.year}-${this.month.padStart(2,'0')}-${this.day.padStart(2,'0')}`:'');
  }
}
