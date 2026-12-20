import { inject, Injectable } from "@angular/core"
import { HttpClient, HttpParams } from "@angular/common/http"
import { Observable } from "rxjs"

export type PresignRes = { url: string; expiresSeconds: number }

/** ===== SERVICE ===== */
@Injectable({ providedIn: "root" })
export class MediaService {
    private http = inject(HttpClient)

    presign(key: string): Observable<PresignRes> {
        const query = new HttpParams().set("key", key)
        return this.http.get<PresignRes>("/api/media/presign", { params: query })
    }
}