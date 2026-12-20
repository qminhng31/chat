import { Injectable, signal } from '@angular/core';

export interface User {
  id: number; code: string; fullName: string; email: string; phone: string;
  role: 'ADMIN' | 'AGENT'; status: 'ACTIVE' | 'DISABLED';
  dob: string | null; gender: string | null; createdAt: string;
  avatarUrl: string | null;
}
@Injectable({ providedIn: 'root' })
export class AuthStore {
  readonly user = signal<User | null>(null);
  token: string | null = null;
  setSession(data: { accessToken: string; user: User }) { this.token = data.accessToken; this.user.set(data.user); }
  clear() { this.token = null; this.user.set(null); }
}
