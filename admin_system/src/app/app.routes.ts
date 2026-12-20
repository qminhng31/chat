import { Routes } from '@angular/router';
import { authGuard, adminGuard } from './core/auth.guard';
import { LoginComponent } from './auth/login.component';
import { RegisterComponent } from './auth/register.component';
import { ForgotPasswordComponent } from './auth/forgot-password.component';
import { AppShellComponent } from './shared/app-shell.component';

export const routes: Routes = [
  { path: 'login', component: LoginComponent, title: 'Đăng nhập · Chat' },
  { path: 'register', component: RegisterComponent, title: 'Tạo tài khoản · Chat' },
  { path: 'forgot-password', component: ForgotPasswordComponent, title: 'Quên mật khẩu · Chat' },
  { path: '', component: AppShellComponent, canActivate: [authGuard], canActivateChild: [authGuard], children: [
    { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
    { path: 'dashboard', loadComponent: () => import('./pages/dashboard.component').then(m => m.DashboardComponent), title: 'Tổng quan · Chat' },
    { path: 'inbox', loadComponent: () => import('./pages/inbox.component').then(m => m.InboxComponent), title: 'Inbox CSKH · Chat' },
    { path:'chatbot/trials',canActivate:[adminGuard],data:{configTab:'trials'},loadComponent:()=>import('./pages/chatbot-settings.component').then(m=>m.ChatbotSettingsComponent),title:'Phiên chạy thử · Chat' },
    { path:'chatbot/trials/:trialId',canActivate:[adminGuard],canDeactivate:[(component:{confirmLeave:()=>boolean})=>component.confirmLeave()],loadComponent:()=>import('./pages/chatbot-settings.component').then(m=>m.ChatbotSettingsComponent),title:'Cấu hình phiên chạy thử · Chat' },
    { path: 'chatbot', canActivate: [adminGuard], canDeactivate: [(component: {confirmLeave:()=>boolean})=>component.confirmLeave()], loadComponent: () => import('./pages/chatbot-settings.component').then(m => m.ChatbotSettingsComponent), title: 'Cấu hình chatbot · Chat' },
    { path: 'account', redirectTo: 'dashboard', pathMatch: 'full' },
    { path: 'sessions', redirectTo: 'dashboard', pathMatch: 'full' },
    { path: 'users', canActivate: [adminGuard], loadComponent: () => import('./pages/users.component').then(m => m.UsersComponent), title: 'Nhân viên CSKH · Chat' },
  ]},
  { path: '**', redirectTo: 'dashboard' },
];
