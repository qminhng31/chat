import { Injectable, OnDestroy, signal } from '@angular/core';

export interface AppNotification { id:number; message:string; kind:'success'|'error'; createdAt:number; }

@Injectable({providedIn:'root'})
export class NotificationService implements OnDestroy {
  readonly notices=signal<readonly AppNotification[]>([]);
  private timer?:ReturnType<typeof setTimeout>;
  private sequence=0;
  success(message:string){this.show(message,'success');}
  error(message:string){this.show(message,'error');}
  private show(message:string,kind:AppNotification['kind']){
    this.clear();
    this.notices.set([{id:++this.sequence,message,kind,createdAt:performance.now()}]);
    this.timer=setTimeout(()=>this.clear(),5000);
  }
  clear(id?:number){
    if(id!==undefined&&this.notices()[0]?.id!==id)return;
    clearTimeout(this.timer);this.timer=undefined;this.notices.set([]);
  }
  ngOnDestroy(){this.clear();}
}
