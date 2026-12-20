import { ChangeDetectorRef, Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AuthService } from '../services/auth.service';

@Component({
  standalone: true,
  imports: [CommonModule],
  templateUrl: `./dashboard.component.html`
})
export class DashboardComponent {
  private auth = inject(AuthService);
  private cdr = inject(ChangeDetectorRef);

  out = '';

  logout() {
    this.auth.logout().subscribe({
      next: () => { this.out = 'Đã đăng xuất.'; this.cdr.markForCheck(); },
      error: (e) => { this.out = JSON.stringify(e?.error ?? e, null, 2); this.cdr.markForCheck(); }
    });
  }
}