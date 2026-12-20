import {
    ChangeDetectorRef,
    Component,
    EventEmitter,
    inject,
    Input,
    OnInit,
    Output,
} from "@angular/core"
import { Observable, forkJoin, of } from "rxjs"
import { catchError, finalize, map } from "rxjs/operators"
import { ListingsService } from "../../../../services/listings.service"
import { CommonModule } from "@angular/common"
import { FormsModule } from "@angular/forms"
import { UserCardComponent } from "../../util/user-card/user-card.component"
import { AutoSelectOnFirstClickDirective } from "../../../directives/auto-select-on-first-click.directive";
import { MediaService } from "../../../../services/media.service"

type ListingRes = any

@Component({
    selector: "app-listing-info",
    standalone: true,
    templateUrl: "./info.component.html",
    imports: [
        CommonModule,
        FormsModule,
        UserCardComponent,
        AutoSelectOnFirstClickDirective
    ]
})
export class ListingInfoComponent implements OnInit {
    private listingsService = inject(ListingsService)
    private mediaService = inject(MediaService)
    private cdr = inject(ChangeDetectorRef)

    @Input() listingId!: number
    @Input() role: string = "AGENT"

    @Output() preview = new EventEmitter<string>()
    @Output() toast = new EventEmitter<string>()
    @Output() refreshActivity = new EventEmitter()

    listing?: ListingRes & {
        primaryImageUrl?: string | null
        paymentInfoImageUrl?: string | null
    }

    // ===== LISTING =====
    loadingListing = false
    listingErr = ""

    // ===== EDIT DIALOG =====
    listingDialogOpen = false
    listingDialogErr = ""
    listingSaving = false

    editListingForm: {
        name: string
        capacity: number | null
        address: string
        locationLink: string
        paymentInfo: string
        bookingDepositPercent: number | null
        holdDepositPercent: number | null
        coverFile?: File | null
        coverFileName?: string
        paymentFile?: File | null
        paymentFileName?: string
        removePaymentImage: boolean
    } = {
            name: "",
            capacity: null,
            address: "",
            locationLink: "",
            paymentInfo: "",
            bookingDepositPercent: 0,
            holdDepositPercent: 0,
            coverFile: null,
            paymentFile: null,
            removePaymentImage: false,
        }

    coverPreviewUrl: string | null = null
    paymentPreviewUrl: string | null = null

    get canEdit(): boolean {
        return this.role === "HOST" || this.role === "ADMIN"
    }

    ngOnInit() {
        this.loadListing()
    }

    percentText(v: any): string {
        const n = Number(v)
        if (!Number.isFinite(n)) return "0%"
        return `${Math.trunc(n)}%`
    }

    // ===== helpers =====
    private presignUrlOrNull(key: string | null): Observable<string | null> {
        if (!key) return of(null)

        return this.mediaService.presign(key).pipe(
            map((r: any) => r?.url ?? null),
            catchError(() => of(null))
        )
    }

    loadListing() {
        const id = Number(this.listingId || 0)
        if (!id) return

        this.loadingListing = true
        this.listingErr = ""
        this.cdr.markForCheck()

        this.listingsService
            .getListingInfo(id)
            .pipe(
                finalize(() => {
                    this.loadingListing = false
                    this.cdr.markForCheck()
                })
            )
            .subscribe({
                next: (res: any) => {
                    forkJoin({
                        coverUrl: this.presignUrlOrNull(res.primaryImageObjectKey),
                        payUrl: this.presignUrlOrNull(res.paymentInfoImageObjectKey),
                    }).subscribe({
                        next: ({ coverUrl, payUrl }) => {
                            this.listing = {
                                ...res,
                                primaryImageUrl: coverUrl,
                                paymentInfoImageUrl: payUrl,
                            }
                            this.cdr.markForCheck()
                        },
                        error: () => {
                            this.listing = { ...res, primaryImageUrl: null, paymentInfoImageUrl: null }
                            this.cdr.markForCheck()
                        },
                    })
                },
                error: (e) => {
                    this.listing = undefined
                    this.listingErr = e?.error?.message || "Không tải được thông tin nhà"
                    this.cdr.markForCheck()
                },
            })
    }

    copyLocationLink(link?: string | null) {
        if (!link) return

        navigator.clipboard
            .writeText(link)
            .then(() => this.toast.emit("Đã copy link vị trí"))
            .catch(() => this.toast.emit("Không thể copy link"))
    }

    toBulletLines(value?: string | null): string[] {
        if (!value) return []

        return String(value)
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line.length > 0)
            .map((line) => line.replace(/^[-•]\s*/, "").trim())
            .filter((line) => line.length > 0)
    }

    boolIconClass(v: any): string {
        return this.boolValue(v) ? "text-emerald-600" : "text-red-500"
    }

    boolValue(v: any): boolean {
        if (v === true) return true
        if (v === false) return false

        const s = String(v ?? "").trim().toLowerCase()
        return s === "true" || s === "1" || s === "on"
    }

    openPreview(url?: string | null) {
        if (!url) return
        this.preview.emit(url)
    }

    paymentInfoLines(info?: string | null): string[] {
        if (!info) return []
        return String(info)
            .split(/\r?\n/)
            .filter((x) => x.trim().length > 0)
    }

    get coverEffectiveUrl(): string | null {
        return this.coverPreviewUrl || this.listing?.primaryImageUrl || null
    }

    get paymentEffectiveUrl(): string | null {
        return this.editListingForm.removePaymentImage
            ? this.paymentPreviewUrl || null
            : this.paymentPreviewUrl || this.listing?.paymentInfoImageUrl || null
    }

    private revokePreview(url: string | null) {
        if (url && url.startsWith("blob:")) URL.revokeObjectURL(url)
    }

    // ===== EDIT =====
    openEditListingDialog() {
        if (!this.canEdit) return

        this.listingDialogErr = ""
        const l = this.listing

        this.revokePreview(this.coverPreviewUrl)
        this.revokePreview(this.paymentPreviewUrl)

        this.coverPreviewUrl = l?.primaryImageUrl || null
        this.paymentPreviewUrl = l?.paymentInfoImageUrl || null

        this.editListingForm = {
            name: String(l?.name ?? "").trim(),
            capacity: l?.capacity ?? null,
            address: String(l?.address ?? "").trim(),
            locationLink: String(l?.locationLink ?? "").trim(),
            paymentInfo: String(l?.paymentInfo ?? "").trim(),
            bookingDepositPercent: Number(l?.bookingDepositPercent ?? 0),
            holdDepositPercent: Number(l?.holdDepositPercent ?? 0),
            coverFile: null,
            coverFileName: "",
            paymentFile: null,
            paymentFileName: "",
            removePaymentImage: false,
        }

        this.listingDialogOpen = true
        this.cdr.markForCheck()
    }

    closeEditListingDialog() {
        if (this.listingSaving) return

        if (this.coverPreviewUrl?.startsWith("blob:")) this.revokePreview(this.coverPreviewUrl)
        if (this.paymentPreviewUrl?.startsWith("blob:")) this.revokePreview(this.paymentPreviewUrl)

        this.coverPreviewUrl = null
        this.paymentPreviewUrl = null

        this.listingDialogOpen = false
        this.listingDialogErr = ""
        this.cdr.markForCheck()
    }

    onPickCoverFile(ev: Event) {
        const input = ev.target as HTMLInputElement
        const f = input?.files?.[0]
        if (!f) return

        this.editListingForm.coverFile = f
        this.editListingForm.coverFileName = f.name

        if (this.coverPreviewUrl?.startsWith("blob:")) this.revokePreview(this.coverPreviewUrl)
        this.coverPreviewUrl = URL.createObjectURL(f)

        this.cdr.markForCheck()
    }

    clearCoverFile(input?: HTMLInputElement) {
        if (input) input.value = ""

        this.editListingForm.coverFile = null
        this.editListingForm.coverFileName = ""

        if (this.coverPreviewUrl?.startsWith("blob:")) this.revokePreview(this.coverPreviewUrl)
        this.coverPreviewUrl = this.listing?.primaryImageUrl || null

        this.cdr.markForCheck()
    }

    onPickPaymentFile(ev: Event) {
        const input = ev.target as HTMLInputElement
        const f = input?.files?.[0]
        if (!f) return

        this.editListingForm.paymentFile = f
        this.editListingForm.paymentFileName = f.name

        if (this.paymentPreviewUrl?.startsWith("blob:")) this.revokePreview(this.paymentPreviewUrl)
        this.paymentPreviewUrl = URL.createObjectURL(f)

        this.cdr.markForCheck()
    }

    clearPaymentFile(input?: HTMLInputElement) {
        if (input) input.value = ""

        this.editListingForm.paymentFile = null
        this.editListingForm.paymentFileName = ""

        if (this.paymentPreviewUrl?.startsWith("blob:")) this.revokePreview(this.paymentPreviewUrl)
        this.paymentPreviewUrl = this.listing?.paymentInfoImageUrl || null

        this.cdr.markForCheck()
    }

    removePaymentImage(paymentInput?: HTMLInputElement) {
        this.clearPaymentFile(paymentInput)
        this.paymentPreviewUrl = null
        this.editListingForm.removePaymentImage = true
        this.cdr.markForCheck()
    }

    private appendIfChanged(fd: FormData, key: string, nextVal: any, oldVal: any) {
        const n = nextVal ?? ""
        const o = oldVal ?? ""
        if (String(n).trim() === String(o).trim()) return
        fd.append(key, String(n).trim())
    }

    private toValidPercent(v: any): number | null {
        const n = Number(v)
        if (!Number.isFinite(n)) return null
        const i = Math.trunc(n)
        if (i < 0 || i > 100) return null
        return i
    }

    saveListingInfo() {
        if (!this.canEdit) return

        this.listingDialogErr = ""

        const l = this.listing
        if (!l) {
            this.listingDialogErr = "Không tải được dữ liệu nhà"
            this.cdr.markForCheck()
            return
        }

        const name = String(this.editListingForm.name || "").trim()
        const address = String(this.editListingForm.address || "").trim()
        const locationLink = String(this.editListingForm.locationLink || "").trim()
        const paymentInfo = String(this.editListingForm.paymentInfo || "").trim()

        if (!name) {
            this.listingDialogErr = "Tên nhà không được trống"
            this.cdr.markForCheck()
            return
        }

        const cap = this.editListingForm.capacity
        if (cap == null || !Number.isFinite(Number(cap)) || Number(cap) < 1 || Number(cap) > 100) {
            this.listingDialogErr = "Sức chứa phải nằm trong khoảng từ 1 đến 100"
            this.cdr.markForCheck()
            return
        }

        if (!address) {
            this.listingDialogErr = "Địa chỉ không được trống"
            this.cdr.markForCheck()
            return
        }

        if (!paymentInfo) {
            this.listingDialogErr = "Thông tin thanh toán không được trống"
            this.cdr.markForCheck()
            return
        }

        const bookingDepositPercent = this.toValidPercent(this.editListingForm.bookingDepositPercent)
        if (bookingDepositPercent == null) {
            this.listingDialogErr = "Mức cọc đặt lịch phải nằm trong khoảng từ 0 đến 100"
            this.cdr.markForCheck()
            return
        }

        const holdDepositPercent = this.toValidPercent(this.editListingForm.holdDepositPercent)
        if (holdDepositPercent == null) {
            this.listingDialogErr = "Mức cọc giữ lịch phải nằm trong khoảng từ 0 đến 100"
            this.cdr.markForCheck()
            return
        }

        const fd = new FormData()

        this.appendIfChanged(fd, "name", name, l.name)
        this.appendIfChanged(fd, "address", address, l.address)
        this.appendIfChanged(fd, "locationLink", locationLink, l.locationLink)
        this.appendIfChanged(fd, "capacity", String(Number(cap)), String(l.capacity))
        this.appendIfChanged(fd, "paymentInfo", paymentInfo, l.paymentInfo)
        this.appendIfChanged(fd, "bookingDepositPercent", String(bookingDepositPercent), String(l.bookingDepositPercent ?? 0))
        this.appendIfChanged(fd, "holdDepositPercent", String(holdDepositPercent), String(l.holdDepositPercent ?? 0))

        if (this.editListingForm.coverFile) fd.append("image", this.editListingForm.coverFile)

        if (this.editListingForm.paymentFile) {
            fd.append("paymentInfoImage", this.editListingForm.paymentFile)
        } else if (this.editListingForm.removePaymentImage) {
            fd.append("removePaymentInfoImage", "1")
        }

        if ([...fd.keys()].length === 0) {
            this.listingDialogErr = "Chưa có thay đổi nào"
            this.cdr.markForCheck()
            return
        }

        this.listingSaving = true
        this.cdr.markForCheck()

        this.listingsService
            .updateListing(this.listingId, fd)
            .pipe(
                finalize(() => {
                    this.listingSaving = false
                    this.cdr.markForCheck()
                })
            )
            .subscribe({
                next: () => {
                    this.listingSaving = false
                    this.closeEditListingDialog()
                    this.toast.emit("Đã cập nhật thông tin nhà")
                    this.refreshActivity.emit()
                    this.loadListing()
                    this.cdr.markForCheck()
                },
                error: (e) => {
                    this.listingSaving = false
                    this.listingDialogErr = e?.error?.message || "Cập nhật thất bại"
                    this.cdr.markForCheck()
                },
            })
    }
}
