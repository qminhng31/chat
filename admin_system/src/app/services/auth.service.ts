import { inject, Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { finalize, firstValueFrom, Observable, shareReplay, tap } from 'rxjs';
import { AuthStore, User } from '../core/auth.store';

type SessionResult = { accessToken: string; user: User };
@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);
  readonly store = inject(AuthStore);
  readonly config = signal({ devOtp: false, allowSignup: false, userCodeLength: 4 });
  private refreshing?: Observable<SessionResult>;
  async initialize() {
    const tasks = [
      firstValueFrom(this.http.get<ReturnType<typeof this.config>>('/api/auth/config')).then(config => this.config.set(config)).catch(() => {}),
      firstValueFrom(this.refresh()).catch(() => this.store.clear()),
    ];
    await Promise.all(tasks);
  }
  login(body: { identifier: string; password: string }) {
    return firstValueFrom(this.http.post<SessionResult>('/api/auth/login', body).pipe(tap(data => this.store.setSession(data))));
  }
  refresh(): Observable<SessionResult> {
    if (!this.refreshing) this.refreshing = this.http.post<SessionResult>('/api/auth/refresh', {}).pipe(
      tap(data => this.store.setSession(data)), finalize(() => { this.refreshing = undefined; }),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    return this.refreshing;
  }
  async logout() {
    await firstValueFrom(this.http.post('/api/auth/logout', {}));
    this.store.clear();
  }
}
