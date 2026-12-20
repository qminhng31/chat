import { ClearableFieldComponent } from '../../../../ui/clearable-field.component';
import { NotificationService } from '../core/notification.service';
import { Component, DestroyRef, inject, OnInit, OnDestroy, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ApiService, errorMessage } from '../core/api.service';
import { User } from '../core/auth.store';

@Component({
  standalone: true, imports: [ClearableFieldComponent,FormsModule, ReactiveFormsModule],
  templateUrl: './users.component.html',
})
export class UsersComponent implements OnInit, OnDestroy {
  private route = inject(ActivatedRoute); private router = inject(Router); private destroyRef = inject(DestroyRef);
  private notices=inject(NotificationService);private api = inject(ApiService); private fb = inject(FormBuilder);
  readonly users = signal<User[]>([]); readonly total = signal(0); readonly page = signal(1);
  readonly loading = signal(false); readonly error = signal('');
  readonly creating = signal(false); readonly saving = signal(false); readonly createError = signal('');
  pageSize = 20;
  get totalPages(){return Math.max(1,Math.ceil(this.total()/this.pageSize));}
  private searchTimer?: ReturnType<typeof setTimeout>;
  private requestId = 0;
  scheduleSearch(){clearTimeout(this.searchTimer);this.searchTimer=setTimeout(()=>this.search(),200);}
  ngOnDestroy(){clearTimeout(this.searchTimer);this.requestId++;}
  query = ''; private activeQuery = '';
  form = this.fb.nonNullable.group({ code: ['', [Validators.required, Validators.pattern(/^[0-9]{4}$/)]], fullName: ['', [Validators.required, Validators.minLength(2)]], email: ['', [Validators.required, Validators.email]], phone: ['', Validators.required], password: ['', Validators.required] });
  ngOnInit() {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      this.query = this.activeQuery = (params.get('q') || '').slice(0,100);
      const size = Number(params.get('pageSize'));
      this.pageSize = [5,10,20,50,100].includes(size) ? size : 20;
      const page = Number(params.get('page'));
      this.page.set(Number.isInteger(page) && page > 0 && page <= 10000 ? page : 1);
      void this.load();
    });
  }
  private navigateList(page: number) {
    return this.router.navigate([], { relativeTo: this.route, queryParams: {
      q: this.query.trim() || null, page: page > 1 ? page : null, pageSize: this.pageSize !== 20 ? this.pageSize : null,
    } });
  }
  async load() {
    const requestId = ++this.requestId;
    this.loading.set(true); this.error.set('');
    try { const data = await this.api.get<{users: User[]; total: number}>(`/admin/users?q=${encodeURIComponent(this.activeQuery)}&page=${this.page()}&pageSize=${this.pageSize}`); if(requestId !== this.requestId)return; this.users.set(data.users); this.total.set(data.total); }
    catch (error) { if(requestId === this.requestId)this.error.set(errorMessage(error)); } finally { if(requestId === this.requestId)this.loading.set(false); }
  }
  search() { clearTimeout(this.searchTimer); void this.navigateList(1); }
  changePage(delta: number) { void this.navigateList(this.page() + delta); }
  openCreate() { this.form.reset(); this.createError.set(''); this.creating.set(true); }
  async create() {
    if (this.saving()) return;
    if (this.form.controls.code.invalid) { this.form.controls.code.markAsTouched(); this.createError.set('Mã người dùng phải gồm đúng 4 chữ số'); return; }
    if (this.form.invalid) { this.form.markAllAsTouched(); this.createError.set('Điền đầy đủ thông tin'); return; }
    this.saving.set(true); this.createError.set('');
    try { const data = await this.api.post<{user: User}>('/admin/users', this.form.getRawValue()); this.creating.set(false); this.form.reset(); this.notices.success(`Đã tạo nhân viên ${data.user.fullName}, mã ${data.user.code}.`); if(this.page() > 1)await this.navigateList(1);else await this.load(); }
    catch (error) { this.createError.set(errorMessage(error)); } finally { this.saving.set(false); }
  }
  async toggleStatus(user: User) {
    const disable = user.status === 'ACTIVE';
    if (!window.confirm(`${disable ? 'Khóa và đăng xuất mọi thiết bị của' : 'Mở khóa'} ${user.fullName}?`)) return;
    this.loading.set(true); this.error.set('');
    try { const data = await this.api.patch<{message: string}>(`/admin/users/${user.id}/status`, { status: disable ? 'DISABLED' : 'ACTIVE' }); this.notices.success(data.message); await this.load(); }
    catch (error) { this.error.set(errorMessage(error)); } finally { this.loading.set(false); }
  }
}
