import { Component, ElementRef, afterRenderEffect, inject, viewChild } from '@angular/core';
import { NotificationService } from '../core/notification.service';
import { AuthStore } from '../core/auth.store';

@Component({
  selector:'app-success-toast',standalone:true,
  templateUrl:'./success-toast.component.html',styleUrl:'./success-toast.component.css',
})
export class SuccessToastComponent {
  readonly notifications=inject(NotificationService);
  readonly auth=inject(AuthStore);
  readonly popoverSupported='showPopover' in HTMLElement.prototype;
  private host=inject<ElementRef<HTMLElement>>(ElementRef);
  private toast=viewChild<ElementRef<HTMLElement>>('toast');
  constructor(){
    afterRenderEffect(onCleanup=>{
      const element=this.toast()?.nativeElement,notice=this.notifications.notices()[0];
      if(!element||!notice)return;
      const place=()=>{
        if(this.notifications.notices()[0]?.id!==notice.id)return;
        // A toast must be inside the active modal to remain clickable, even in the top layer.
        const dialog=Array.from(document.querySelectorAll<HTMLDialogElement>('dialog:modal')).at(-1);
        const parent=dialog||this.host.nativeElement;
        if(element.parentElement!==parent){
          if(this.popoverSupported&&element.matches(':popover-open'))element.hidePopover();
          parent.appendChild(element);
          element.style.setProperty('--toast-delay',`${-Math.max(0,performance.now()-notice.createdAt)}ms`);
        }
        if(this.popoverSupported&&!element.matches(':popover-open'))element.showPopover();
      };
      place();
      const observer=new MutationObserver(place);
      observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open']});
      onCleanup(()=>observer.disconnect());
    });
  }
}
