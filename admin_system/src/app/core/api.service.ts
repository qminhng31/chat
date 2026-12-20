import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  get<T>(path: string) { return firstValueFrom(this.http.get<T>('/api' + path)); }
  post<T>(path: string, body: unknown = {}) { return firstValueFrom(this.http.post<T>('/api' + path, body)); }
  put<T>(path: string, body: unknown) { return firstValueFrom(this.http.put<T>('/api' + path, body)); }
  patch<T>(path: string, body: unknown) { return firstValueFrom(this.http.patch<T>('/api' + path, body)); }
  delete<T>(path: string,body?:unknown) { return firstValueFrom(this.http.delete<T>('/api' + path,{body})); }
  blob(path:string){return firstValueFrom(this.http.get('/api'+path,{responseType:'blob'}));}
  upload<T>(path:string,file:File){return firstValueFrom(this.http.post<T>('/api'+path,file,{headers:{'Content-Type':'application/octet-stream','X-File-Name':encodeURIComponent(file.name),'X-File-Type':file.type||'text/plain'}}));}
}
export function errorMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 0) return 'Không kết nối được máy chủ, vui lòng thử lại';
    const errors = error.error?.errors as Record<string, string> | undefined;
    return errors ? Object.values(errors).filter(Boolean).join(' ') : error.error?.message || 'Không thể thực hiện thao tác, vui lòng thử lại sau';
  }
  return 'Không thể thực hiện thao tác, vui lòng thử lại sau';
}
export interface Verification { verificationId: string; expiresAt: string; devCodes?: { email: string; phone: string }; emailNeedsVerification?: boolean; phoneNeedsVerification?: boolean; }
