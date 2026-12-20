import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Subscription } from 'rxjs';
import { AuthStore } from '../../core/auth.store';

@Injectable({providedIn:'root'})
export class AvatarStore {
  private auth=inject(AuthStore); private http=inject(HttpClient);
  private avatarUrl=computed(()=>this.auth.user()?.avatarUrl || null);
  readonly source=signal<string|null>(null);
  private request?:Subscription;
  constructor(){
    effect(()=>{
      const url=this.avatarUrl();untracked(()=>{this.request?.unsubscribe();this.clear();
      if(url)this.request=this.http.get(url,{responseType:'blob'}).subscribe({next:blob=>this.source.set(URL.createObjectURL(blob)),error:()=>this.clear()});});
    });
    inject(DestroyRef).onDestroy(()=>{this.request?.unsubscribe();this.clear();});
  }
  private clear(){const previous=this.source();if(previous)URL.revokeObjectURL(previous);this.source.set(null);}
}
