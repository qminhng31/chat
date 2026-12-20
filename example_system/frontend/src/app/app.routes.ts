import { Routes } from '@angular/router';
import { LoginComponent } from './auth/login.component';
import { RegisterComponent } from './auth/register.component';
import { DashboardComponent } from './pages/dashboard.component';
import { authGuard } from './core/auth.guard';
import { ForgotPasswordComponent } from './auth/forgot-password.component';
import { AdminAddListingComponent } from './admin/pages/add-listing/admin-add-listing.component';
import { AdminAppShellComponent } from './shared/layout/admin-app-shell/admin-app-shell.component';
import { AdminListingsComponent } from './admin/pages/listings/admin-listings.component';
import { AdminListingPageComponent } from './admin/pages/listing-page/admin-listing-page.component';
import { adminGuard } from './core/admin.guard';
import { UserAppShellComponent } from './shared/layout/user-app-shell/user-app-shell.component';
import { MyListingsComponent } from './pages/my-listings/my-listings.component';
import { HostListingPageComponent } from './pages/listing-page/host-listing-page/host-listing-page.component';
import { ManagerListingPageComponent } from './pages/listing-page/manager-listing-page/manager-listing-page.component';
import { AgentListingPageComponent } from './pages/listing-page/agent-listing-page/agent-listing-page.component';
import { listingAccessGuard } from './core/listing-access.guard';
import { ListingUnavailableComponent } from './pages/listing-page/#listing-unavailable/listing-unavailable.component';
import { AdminListingUnavailableComponent } from './admin/pages/#listing-unavailable/listing-unavailable.component';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'login' },

  { path: 'login', component: LoginComponent },
  { path: 'register', component: RegisterComponent },
  { path: 'forgot-password', component: ForgotPasswordComponent },

  {
    path: 'admin', component: AdminAppShellComponent, canActivate: [authGuard, adminGuard],
    children: [
      { path: 'listings', component: AdminListingsComponent, data: { title: 'Danh sách nhà' } },
      { path: 'listings/add', component: AdminAddListingComponent, data: { title: 'Thêm nhà' } },
      { path: 'listings/:id', component: AdminListingPageComponent, canActivate: [listingAccessGuard], data: { requiredRole: 'ADMIN' } },
      { path: 'listings/:id/unavailable', component: AdminListingUnavailableComponent },
    ]
  },

  {
    path: '', component: UserAppShellComponent, canActivate: [authGuard],
    children: [
      { path: 'dashboard', component: DashboardComponent, data: { title: 'Thông tin tổng hợp' } },
      { path: 'listings', component: MyListingsComponent, data: { title: 'Danh sách nhà' } },
      { path: 'listings/:id/host', component: HostListingPageComponent, canActivate: [listingAccessGuard], data: { requiredRole: 'HOST' } },
      { path: 'listings/:id/manager', component: ManagerListingPageComponent, canActivate: [listingAccessGuard], data: { requiredRole: 'MANAGER' } },
      { path: 'listings/:id/agent', component: AgentListingPageComponent, canActivate: [listingAccessGuard], data: { requiredRole: 'AGENT' } },
      { path: 'listings/:id/unavailable', component: ListingUnavailableComponent },
    ]
  },

  { path: '**', redirectTo: 'login' },
];