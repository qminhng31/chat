import { Injectable, inject } from "@angular/core"
import { HttpClient } from "@angular/common/http"
import { Observable } from "rxjs"

export type UserGender = "MALE" | "FEMALE" | "OTHER"
export type VerifyChannel = "EMAIL" | "PHONE"

export type UserProfile = {
  code: string
  avatarUrl: string | null
  fullName: string
  email: string
  phone: string
  dob: string | null
  gender?: UserGender | null
}

export type UpdateAvatarRes = {
  message: string
  avatarUrl: string | null
}

export type UpdateUserInfoPayload = {
  fullName?: string
  full_name?: string
  email?: string
  phone?: string
  verificationSessionId?: string
  dob?: string | null
  gender?: UserGender | null
}

export type UpdateUserInfoRes = {
  message: string
  user: {
    id: number
    code: string
    email: string | null
    phone: string | null
    fullName: string
    dob: string | null
    gender: UserGender | null
    role: string
    status: string
    avatarObjectKey: string | null
  }
}

export type StartProfileUpdateVerificationPayload = {
  email?: string
  phone?: string
}

export type StartProfileUpdateVerificationRes = {
  ok: true
  message: string
  verificationSessionId: string
  emailRequired: boolean
  phoneRequired: boolean
}

export type VerifyProfileUpdatePayload = {
  verificationSessionId: string
  channel: VerifyChannel
  code: string
}

export type VerifyProfileUpdateRes = {
  ok: true
  emailVerified: boolean
  phoneVerified: boolean
}

@Injectable({ providedIn: "root" })
export class UserService {
  private http = inject(HttpClient)

  getByCode(code: string): Observable<UserProfile> {
    return this.http.get<UserProfile>(
      `/api/users/${encodeURIComponent(code)}`
    )
  }

  me(): Observable<UserProfile> {
    return this.http.get<UserProfile>(
      `/api/users/profile`
    )
  }

  updateInfo(
    payload: UpdateUserInfoPayload
  ): Observable<UpdateUserInfoRes> {
    return this.http.patch<UpdateUserInfoRes>(
      "/api/users/me",
      payload
    )
  }

  startProfileUpdateVerification(
    payload: StartProfileUpdateVerificationPayload
  ): Observable<StartProfileUpdateVerificationRes> {
    return this.http.post<StartProfileUpdateVerificationRes>(
      "/api/users/me/contact-verification/start",
      payload
    )
  }

  verifyProfileUpdate(
    payload: VerifyProfileUpdatePayload
  ): Observable<VerifyProfileUpdateRes> {
    return this.http.post<VerifyProfileUpdateRes>(
      "/api/users/me/contact-verification/verify",
      payload
    )
  }

  updateAvatar(file: File): Observable<UpdateAvatarRes> {
    const form = new FormData()
    form.append("avatar", file)

    return this.http.put<UpdateAvatarRes>(
      "/api/users/avatar",
      form
    )
  }
}
