import { NotificationService } from '../../core/notification.service';
import { Component, ElementRef, EventEmitter, HostListener, Output, ViewChild, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthStore } from '../../core/auth.store';
import { AuthService } from '../../services/auth.service';
import { errorMessage } from '../../core/api.service';
import { AccountDialogComponent, type AccountAction } from './account-dialog.component';
import { AvatarStore } from './avatar.store';

@Component({selector:'app-account-menu',standalone:true,imports:[AccountDialogComponent],templateUrl:'./account-menu.component.html',styleUrl:'./account-menu.component.css'})
export class AccountMenuComponent{
  private notices=inject(NotificationService);readonly store=inject(AuthStore);readonly avatar=inject(AvatarStore);private auth=inject(AuthService);private router=inject(Router);
  @ViewChild('trigger')trigger?:ElementRef<HTMLButtonElement>;
  @Output()readonly menuOpened=new EventEmitter<void>();
  readonly menuOpen=signal(false);readonly active=signal<AccountAction|null>(null);readonly loggingOut=signal(false);
  readonly actions:{kind:AccountAction;label:string;icon:string}[]=[{kind:'avatar',icon:'fa-regular fa-image',label:'Ảnh đại diện'},{kind:'profile',icon:'fa-regular fa-user',label:'Thông tin cá nhân'},{kind:'sessions',icon:'fa-solid fa-desktop',label:'Thiết bị đăng nhập'},{kind:'password',icon:'fa-solid fa-key',label:'Đổi mật khẩu'}];
  toggleMenu(){this.menuOpen.update(value=>!value);if(this.menuOpen()){this.notices.clear();this.menuOpened.emit();}}
  open(kind:AccountAction){this.menuOpen.set(false);this.active.set(kind);}
  closeDialog(){this.active.set(null);requestAnimationFrame(()=>this.trigger?.nativeElement.focus());}
  showNotice(message:string){this.notices.success(message);}
  @HostListener('document:click')closeMenu(){this.menuOpen.set(false);}
  @HostListener('document:keydown.escape')escape(){this.menuOpen.set(false);}
  async logout(){if(this.loggingOut())return;this.loggingOut.set(true);try{await this.auth.logout();await this.router.navigateByUrl('/login');}catch(error){this.notices.error(errorMessage(error));}finally{this.loggingOut.set(false);}}
}
