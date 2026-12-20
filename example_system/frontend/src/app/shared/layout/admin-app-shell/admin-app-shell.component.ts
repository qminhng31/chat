import {
  ChangeDetectorRef,
  Component,
  OnDestroy,
  OnInit,
  ViewChild,
  inject,
} from "@angular/core"
import { CommonModule, Location } from "@angular/common"
import {
  ActivatedRoute,
  NavigationEnd,
  NavigationStart,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from "@angular/router"
import { toSignal } from "@angular/core/rxjs-interop"
import { Subscription } from "rxjs"
import { filter, map } from "rxjs/operators"
import {
  UpdateUserInfoPayload,
  UserProfile,
  UserService,
} from "../../../services/users.service"
import { ProfileComponent, ProfileUser } from "../profile-component/profile.component"
import { ImgPreviewComponent } from "../../components/util/img-preview/img-preview.component"
import { AuthService } from "../../../services/auth.service"
import { ProfileInfoDialogComponent } from "../profile-info-dialog/profile-info-dialog.component"
import { AvatarDialogComponent } from "../avatar-dialog/avatar-dialog.component"
import { SuccessToastComponent } from "../../components/util/success-toast/success-toast.component"
import {
  ChangePasswordDialogComponent,
  ChangePasswordFieldErrors,
  ChangePasswordPayload,
} from "../change-password-dialog/change-password-dialog.component"

type NavItem = {
  label: string
  icon?: string
  to: string
}

type Trigger = "imperative" | "popstate" | "hashchange"

@Component({
  standalone: true,
  selector: "admin-app-shell",
  imports: [
    CommonModule,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    ProfileComponent,
    ImgPreviewComponent,
    SuccessToastComponent,
    AvatarDialogComponent,
    ProfileInfoDialogComponent,
    ChangePasswordDialogComponent,
  ],
  templateUrl: "./admin-app-shell.component.html",
})
export class AdminAppShellComponent implements OnInit, OnDestroy {
  @ViewChild("toast")
  successToastCmp?: SuccessToastComponent;

  @ViewChild(ImgPreviewComponent)
  imgPreview?: ImgPreviewComponent;

  openPreview(url: string | null) {
    if (!url) return;
    this.imgPreview?.open(url);
  }

  closePreview() {
    this.imgPreview?.close();
  }

  showSuccess(msg: string) {
    this.successToastCmp?.show(msg);
  }

  private router = inject(Router)
  private location = inject(Location)
  private route = inject(ActivatedRoute)
  private userService = inject(UserService)
  private authService = inject(AuthService)
  private logoutSub?: Subscription
  private cdr = inject(ChangeDetectorRef)

  private navSub?: Subscription
  private titleSub?: Subscription
  private timer?: ReturnType<typeof setInterval>
  private lastTrigger: Trigger = "imperative"

  private stack: string[] = []
  private idx = 0

  vnTime = ""
  title = ""

  user = toSignal(this.userService.me())

  nav: NavItem[] = [
    { label: "Tổng hợp", icon: "fa-solid fa-chart-column", to: "/admin/dashboard" },
    { label: "Nhà", icon: "fa-solid fa-house", to: "/admin/listings" },
    { label: "Người dùng", icon: "fa-solid fa-user", to: "/admin/users" },
    { label: "Yêu cầu", icon: "fa-solid fa-clipboard-question", to: "/admin/requests" },
    { label: "Tin nhắn", icon: "fa-solid fa-message", to: "/admin/messages" },
    { label: "Báo lỗi", icon: "fa-solid fa-flag", to: "/admin/reports" },
    { label: "Góp ý", icon: "fa-solid fa-pen-to-square", to: "/admin/feedbacks" },
  ]

  avatarDialogOpen = false
  avatarUrlOverride: string | null | undefined = undefined
  isSavingAvatar = false
  avatarSaveError: string | null = null
  profileDialogOpen = false
  isSavingProfile = false
  profileSaveError: string | null = null
  profileInfoOverride: Partial<UserProfile> | null = null
  changePasswordDialogOpen = false
  isChangingPassword = false
  changePasswordError: string | null = null
  changePasswordErrors: ChangePasswordFieldErrors | null = null

  constructor() {
    const initial = this.normalizeUrl(this.router.url)
    this.stack = [initial]
    this.idx = 0

    this.navSub = this.router.events.subscribe((ev) => {
      if (ev instanceof NavigationStart) {
        // navigationTrigger có thể undefined => fallback
        this.lastTrigger = (ev.navigationTrigger ?? "imperative") as Trigger
        return
      }

      if (ev instanceof NavigationEnd) {
        const url = this.normalizeUrl(ev.urlAfterRedirects)

        // 0) ignore if same as current
        if (this.stack[this.idx] === url) return

        // 1) popstate: back/forward của browser hoặc location.back/forward
        //    -> KHÔNG cắt forward, KHÔNG push (nếu url đã có trong stack)
        if (this.lastTrigger === "popstate") {
          const pos = this.stack.lastIndexOf(url)

          if (pos !== -1) {
            this.idx = pos
            return
          }

          // trường hợp hiếm: url chưa từng xuất hiện (vd: external state)
          // -> append để sync
          this.stack.push(url)
          this.idx = this.stack.length - 1
          return
        }

        // 2) hashchange: coi như popstate (không push tràn lan)
        if (this.lastTrigger === "hashchange") {
          const pos = this.stack.lastIndexOf(url)
          if (pos !== -1) {
            this.idx = pos
            return
          }
          this.stack.push(url)
          this.idx = this.stack.length - 1
          return
        }

        // 3) imperative: click sidebar / router.navigate
        //    -> nếu đang ở giữa stack thì cắt forward giống browser
        if (this.idx < this.stack.length - 1) {
          this.stack = this.stack.slice(0, this.idx + 1)
        }

        // tránh duplicate nếu url trùng item cuối (đôi khi do redirect chain)
        if (this.stack[this.stack.length - 1] !== url) {
          this.stack.push(url)
          this.idx = this.stack.length - 1
        }
      }
    })

    // lấy title
    this.titleSub = this.router.events
      .pipe(
        filter((e): e is NavigationEnd => e instanceof NavigationEnd),
        map(() => {
          // lấy route con sâu nhất
          let r: ActivatedRoute = this.route
          while (r.firstChild) r = r.firstChild

          return (r.snapshot.data?.["title"] as string) || ""
        })
      )
      .subscribe((title) => {
        this.title = title
      })
  }

  ngOnInit() {
    this.updateClock()
    this.timer = setInterval(() => {
      this.updateClock()
      this.cdr.markForCheck()
    }, 1000)
  }

  ngOnDestroy() {
    this.navSub?.unsubscribe()
    this.titleSub?.unsubscribe()
    this.logoutSub?.unsubscribe()

    if (this.timer) {
      clearInterval(this.timer)
    }
  }

  /**
   * Normalize để sidebar click không spam history bằng query params.
   * Nếu muốn giữ query cho một số route (vd calendar), bật phần allowlist bên dưới.
   */
  private normalizeUrl(url: string): string {
    // --- OPTION: giữ query cho calendar/detail ---
    // if (url.startsWith('/admin/listings/') && url.includes('/calendar')) return url

    // mặc định: bỏ query + fragment
    const q = url.indexOf("?")
    const h = url.indexOf("#")
    const cut = q === -1 ? h : h === -1 ? q : Math.min(q, h)
    return cut === -1 ? url : url.slice(0, cut)
  }

  get canGoBack(): boolean {
    return this.idx > 0
  }

  get canGoForward(): boolean {
    return this.idx < this.stack.length - 1
  }

  goBack(): void {
    if (!this.canGoBack) return
    this.location.back()
  }

  goForward(): void {
    if (!this.canGoForward) return
    this.location.forward()
  }

  openAvatarDialog() {
    this.avatarSaveError = null
    this.avatarDialogOpen = true
  }

  closeAvatarDialog() {
    if (this.isSavingAvatar) return

    this.avatarDialogOpen = false
    this.avatarSaveError = null
  }

  confirmAvatar(file: File) {
    if (this.isSavingAvatar) return

    this.isSavingAvatar = true
    this.avatarSaveError = null

    this.userService.updateAvatar(file).subscribe({
      next: ({ avatarUrl, message }) => {
        this.avatarUrlOverride = avatarUrl
        this.isSavingAvatar = false
        this.closeAvatarDialog()
        this.showSuccess(message || "Cập nhật ảnh đại diện thành công")
      },
      error: () => {
        this.isSavingAvatar = false
        this.avatarSaveError = "Không thể cập nhật ảnh đại diện"
      },
    })
  }

  get effectiveUser(): UserProfile | null {
    const user = this.user()
    if (!user) return null

    return {
      ...user,
      ...(this.profileInfoOverride ?? {}),
      avatarUrl: this.avatarUrlOverride ?? this.profileInfoOverride?.avatarUrl ?? user.avatarUrl,
    }
  }

  get profileUser(): ProfileUser | null {
    const user = this.effectiveUser
    if (!user) return null

    return {
      ...user,
      avatarUrl: this.avatarUrlOverride ?? user.avatarUrl,
    }
  }
  onEditProfileClick() {
    this.profileSaveError = null
    this.profileDialogOpen = true
  }

  closeProfileDialog() {
    if (this.isSavingProfile) return

    this.profileDialogOpen = false
    this.profileSaveError = null
  }

  saveProfile(payload: UpdateUserInfoPayload) {
    if (this.isSavingProfile) return

    this.isSavingProfile = true
    this.profileSaveError = null

    this.userService.updateInfo(payload).subscribe({
      next: ({ user, message }) => {
        this.profileInfoOverride = {
          code: user.code,
          fullName: user.fullName,
          email: user.email ?? "",
          phone: user.phone ?? "",
          dob: user.dob,
          gender: user.gender,
        }
        this.isSavingProfile = false
        this.profileDialogOpen = false
        this.showSuccess(message || "Cập nhật thông tin cá nhân thành công")
      },
      error: (e) => {
        this.isSavingProfile = false
        this.profileSaveError = e?.error?.message || "Không thể cập nhật thông tin cá nhân"
      },
    })
  }

  onChangePasswordClick() {
    this.changePasswordError = null
    this.changePasswordErrors = null
    this.changePasswordDialogOpen = true
  }

  closeChangePasswordDialog() {
    if (this.isChangingPassword) return

    this.changePasswordDialogOpen = false
    this.changePasswordError = null
    this.changePasswordErrors = null
  }

  saveChangePassword(payload: ChangePasswordPayload) {
    if (this.isChangingPassword) return

    this.isChangingPassword = true
    this.changePasswordError = null
    this.changePasswordErrors = null

    this.authService.changePassword(payload).subscribe({
      next: ({ message }) => {
        this.isChangingPassword = false
        this.changePasswordDialogOpen = false
        this.showSuccess(message || "Đổi mật khẩu thành công")
      },
      error: (e) => {
        this.isChangingPassword = false
        this.changePasswordErrors = e?.error?.errors ?? null
        this.changePasswordError = e?.error?.message || "Không thể đổi mật khẩu"
      },
    })
  }

  onLoginDevicesClick() {
    console.log("Chờ làm thiết bị đăng nhập")
  }

  onLogoutClick() {
    this.logoutSub?.unsubscribe()
    this.logoutSub = this.authService.logout().subscribe({
      next: () => {
        this.router.navigateByUrl("/login")
      },
      error: () => {
        this.router.navigateByUrl("/login")
      },
    })
  }

  private updateClock() {
    const parts = new Intl.DateTimeFormat("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).formatToParts(new Date())

    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ""

    this.vnTime = `${get("day")}/${get("month")}/${get("year")} ${get("hour")}:${get("minute")}:${get("second")}`
  }
}
