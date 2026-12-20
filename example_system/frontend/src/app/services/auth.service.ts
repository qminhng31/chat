import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { AuthStore } from '../core/auth.store';
import { UserGender } from './users.service';

export type AuthSession = {
  id: string
  deviceName: string | null
  ip: string | null
  userAgent: string | null
  createdAt: string
  lastUsedAt: string | null
  expiresAt: string
  isCurrent: boolean
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);
  private store = inject(AuthStore);

  registerStart(body: { email: string; phone: string }) {
    return this.http.post('/api/auth/register/start', body);
  }

  registerVerify(body: {
    email: string;
    phone: string;
    channel: 'EMAIL' | 'PHONE';
    code: string;
  }) {
    return this.http.post('/api/auth/register/verify', body);
  }

  register(body: {
    email: string;
    phone: string;
    fullName: string;
    dob: string;
    gender: UserGender;
    password: string;
  }) {
    return this.http.post('/api/auth/register', body);
  }

  forgotStart(body: { fullName: string; email: string; phone: string }) {
    return this.http.post('/api/auth/forgot/start', body);
  }

  forgotVerify(body: {
    resetSessionId: string;
    channel: 'EMAIL' | 'PHONE';
    code: string;
  }) {
    return this.http.post('/api/auth/forgot/verify', body);
  }

  forgotReset(body: { resetSessionId: string; newPassword: string }) {
    return this.http.post('/api/auth/forgot/reset', body);
  }

  login(body: { identifier: string; password: string }) {
    return this.http
      .post<{ accessToken: string; user: any }>('/api/auth/login', body)
      .pipe(
        tap((res) => this.store.setToken(res.accessToken))
      );
  }

  refresh() {
    // refresh token nằm trong httpOnly cookie, browser tự gửi qua proxy cùng origin
    return this.http
      .post<{ accessToken: string }>('/api/auth/refresh', {})
      .pipe(
        tap((res) => this.store.setToken(res.accessToken))
      );
  }

  logout() {
    return this.http.post('/api/auth/logout', {}).pipe(
      tap(() => this.store.clear())
    );
  }

  getSessions(): Observable<{ sessions: AuthSession[] }> {
    return this.http.get<{ sessions: AuthSession[] }>("/api/auth/sessions")
  }

  revokeSession(sessionId: string): Observable<{ message: string }> {
    return this.http.delete<{ message: string }>(
      `/api/auth/sessions/${sessionId}`
    )
  }

  revokeOtherSessions(): Observable<{ message: string; count: number }> {
    return this.http.delete<{ message: string; count: number }>(
      "/api/auth/sessions/others"
    )
  }

  changePassword(payload: {
    currentPassword: string
    newPassword: string
  }): Observable<{ message: string }> {
    return this.http.put<{ message: string }>(
      "/api/auth/password",
      payload
    )
  }
}
