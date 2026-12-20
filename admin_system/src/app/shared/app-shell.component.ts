import { Component, computed, ElementRef, HostListener, inject, OnDestroy, signal, ViewChild } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthStore } from '../core/auth.store';
import { AccountMenuComponent } from './account/account-menu.component';
import { TabNavigationService, type WorkspaceTab } from './tab-navigation.service';

interface HeaderNotification {
  id:number; title:string; description:string; time:string;
  view:'waiting'|'accepted'|'closed'; read:boolean;
}

@Component({
  standalone: true, imports: [ RouterLink, RouterLinkActive, RouterOutlet, AccountMenuComponent],
  providers: [TabNavigationService],
  styleUrl: './app-shell.component.css',
  templateUrl: './app-shell.component.html',
})
export class AppShellComponent implements OnDestroy {
  readonly store = inject(AuthStore); readonly navigation = inject(TabNavigationService);
  readonly mobileMenu = signal(false); readonly time = signal('');
  private readonly sidebarOverride = signal<boolean | null>(null);
  private readonly sidebarHovered = signal(false);
  private readonly sidebarKeyboardFocus = signal(false);
  readonly sidebarPinned = computed(() => this.sidebarOverride() ?? this.navigation.active() === '/dashboard');
  readonly sidebarExpanded = computed(() => this.sidebarPinned() || this.sidebarHovered() || this.sidebarKeyboardFocus() || this.mobileMenu());
  readonly sidebarToggleLabel = computed(() => this.mobileMenu() ? 'Đóng sidebar' : this.sidebarPinned() ? 'Thu gọn sidebar' : 'Ghim mở sidebar');
  @ViewChild('notificationTrigger') private notificationTrigger?:ElementRef<HTMLButtonElement>;
  @ViewChild('notificationPanel') private notificationPanel?:ElementRef<HTMLElement>;
  @ViewChild(AccountMenuComponent) private accountMenu?:AccountMenuComponent;
  readonly notificationsOpen=signal(false);
  readonly notifications=signal<readonly HeaderNotification[]>([
    {id:1,title:'Có yêu cầu tiếp nhận mới',description:'Khách Minh Anh đang chờ nhân viên hỗ trợ.',time:'2 phút trước',view:'waiting',read:false},
    {id:2,title:'Tin nhắn mới từ khách',description:'Khách Hoàng Nam vừa gửi tin nhắn trong hội thoại đã tiếp nhận.',time:'8 phút trước',view:'accepted',read:false},
    {id:3,title:'Hội thoại đã kết thúc',description:'Hội thoại với khách Thu Hà đã được xử lý xong.',time:'35 phút trước',view:'closed',read:true},
  ]);
  readonly unreadNotifications=computed(()=>this.notifications().filter(item=>!item.read).length);
  readonly nav: {to:WorkspaceTab;label:string;admin:boolean}[] = [{to:'/dashboard',label:'Tổng quan',admin:false},{to:'/inbox',label:'Inbox CSKH',admin:false},{to:'/chatbot',label:'Cấu hình chatbot',admin:true},{to:'/users',label:'Nhân viên CSKH',admin:true}];
  private timer = setInterval(() => this.updateClock(), 1000);
  constructor() { this.updateClock(); }
  pageTitle() { return this.nav.find(item=>item.to === this.navigation.active())?.label || 'Tổng quan'; }
  toggleSidebar() {
    if (this.mobileMenu()) { this.closeMobileSidebar(); return; }
    this.sidebarOverride.set(!this.sidebarPinned());
    this.clearSidebarPreview();
  }
  previewSidebar(event: PointerEvent) {
    this.sidebarKeyboardFocus.set(false);
    if (event.pointerType === 'mouse') this.sidebarHovered.set(true);
  }
  leaveSidebar() { this.sidebarHovered.set(false); }
  focusSidebar(event: FocusEvent) {
    this.sidebarKeyboardFocus.set(event.target instanceof HTMLElement && event.target.matches(':focus-visible'));
  }
  blurSidebar(event: FocusEvent) {
    if (event.currentTarget instanceof HTMLElement && !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) this.sidebarKeyboardFocus.set(false);
  }
  toggleMobileSidebar() {
    if (this.mobileMenu()) { this.closeMobileSidebar(); return; }
    this.closeNotifications(); this.accountMenu?.closeMenu(); this.mobileMenu.set(true);
  }
  closeMobileSidebar() { this.mobileMenu.set(false); this.clearSidebarPreview(); }
  private clearSidebarPreview() { this.sidebarHovered.set(false); this.sidebarKeyboardFocus.set(false); }
  @HostListener('window:resize') resizeSidebar() {
    if (window.matchMedia('(min-width: 768px)').matches) this.closeMobileSidebar();
  }
  private updateClock() {
    const parts=new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'}).formatToParts(new Date());
    const get=(key:string)=>parts.find(part=>part.type===key)?.value||'';
    this.time.set(`${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}:${get('second')}`);
  }
  toggleNotifications(){
    if(this.notificationsOpen()){this.closeNotifications();return;}
    this.accountMenu?.closeMenu();this.closeMobileSidebar();this.notificationsOpen.set(true);
  }
  closeNotifications(returnFocus=false){
    const wasOpen=this.notificationsOpen();this.notificationsOpen.set(false);
    if(returnFocus && wasOpen)this.notificationTrigger?.nativeElement.focus();
  }
  onNotificationKey(event:KeyboardEvent){
    if(event.key!=='ArrowDown')return;
    event.preventDefault();
    if(!this.notificationsOpen())this.toggleNotifications();
    requestAnimationFrame(()=>this.notificationPanel?.nativeElement.querySelector<HTMLElement>('button:not(:disabled),a[href]')?.focus());
  }
  readNotification(id:number){
    this.notifications.update(items=>items.map(item=>item.id===id?{...item,read:true}:item));
    this.closeNotifications();
  }
  readAllNotifications(){this.notifications.update(items=>items.map(item=>({...item,read:true})));}
  @HostListener('document:click',['$event']) onDocumentClick(event:MouseEvent){
    const target=event.target;
    if(target instanceof Node && !this.notificationTrigger?.nativeElement.contains(target) && !this.notificationPanel?.nativeElement.contains(target))this.closeNotifications();
  }
  @HostListener('document:keydown.escape') escape() { this.closeMobileSidebar();this.closeNotifications(true); }
  ngOnDestroy() { clearInterval(this.timer); }
}
