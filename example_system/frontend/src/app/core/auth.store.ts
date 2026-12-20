import { Injectable } from '@angular/core';

const KEY = 'access_token';

@Injectable({ providedIn: 'root' })
export class AuthStore {
  private _token: string | null = localStorage.getItem(KEY);

  get token() {
    return this._token;
  }

  setToken(token: string | null) {
    this._token = token;
    if (token) localStorage.setItem(KEY, token);
    else localStorage.removeItem(KEY);
  }

  clear() {
    this.setToken(null);
  }
}