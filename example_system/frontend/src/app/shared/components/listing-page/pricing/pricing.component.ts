import { CommonModule } from "@angular/common"
import {
    ChangeDetectorRef,
    Component,
    EventEmitter,
    Input,
    Output,
    SimpleChanges,
    inject,
} from "@angular/core"
import { FormsModule } from "@angular/forms"
import { finalize } from "rxjs/operators"
import { ListingsService } from "../../../../services/listings.service"
import { AutoSelectOnFirstClickDirective } from "../../../directives/auto-select-on-first-click.directive"
import { NumberSeparatorDirective } from "../../../directives/number-separator.directive"

type DialogMode = "NONE" | "EDIT_DEFAULT" | "UPSERT_SEASON"

type WeekdayPrices = {
    [k: string]: number
}

type UpsertSeasonForm = {
    id?: number
    name: string
    startDm: string
    endDm: string
    yearMode: "FOREVER" | "ONE_YEAR"
    year: number | null
    weekdayPrices: WeekdayPrices
}

@Component({
    selector: "app-listing-pricing",
    standalone: true,
    imports: [CommonModule, FormsModule, AutoSelectOnFirstClickDirective, NumberSeparatorDirective],
    templateUrl: "./pricing.component.html",
})
export class ListingPricingComponent {
    private listingsService = inject(ListingsService)
    private cdr = inject(ChangeDetectorRef)

    @Input() listingId!: number
    @Input() role: string = ""
    @Input() permissions: any | null = null
    @Input() mode: "sidebar" | "drawer" = "sidebar"

    @Output() toast = new EventEmitter<string>()
    @Output() pricingChanged = new EventEmitter<void>()

    get canSetPrice(): boolean {
        if (this.role === "ADMIN" || this.role === "HOST") return true
        if (this.role === "MANAGER" && !!this.permissions?.canSetPrice) return true
        return false
    }

    pricingLoading = false
    pricingSaving = false
    pricingErr = ""
    pricingDialogErr = ""

    pricing: any | null = null

    weekdayKeys: string[] = ["1", "2", "3", "4", "5", "6", "7"]

    pricingExpanded = false
    seasonExpanded = new Set<number>()

    dialogMode: DialogMode = "NONE"

    editDefaultPrices: WeekdayPrices = { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0, "6": 0, "7": 0 }

    upsertSeasonForm: UpsertSeasonForm = {
        name: "",
        startDm: "",
        endDm: "",
        yearMode: "FOREVER",
        year: null,
        weekdayPrices: { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0, "6": 0, "7": 0 },
    }

    currentYear = new Date().getFullYear()
    nextYear = this.currentYear + 1

    ngOnInit() {
        if (this.canSetPrice) this.loadPricing()
    }

    ngOnChanges(changes: SimpleChanges) {
        if (changes["listingId"] || changes["role"] || changes["permissions"]) {
            if (this.canSetPrice) {
                this.loadPricing()
            } else {
                this.pricing = null
                this.pricingErr = ""
                this.dialogMode = "NONE"
                this.cdr.markForCheck()
            }
        }
    }

    weekdayLabel(w: string) {
        switch (w) {
            case "1": return "Thứ 2"
            case "2": return "Thứ 3"
            case "3": return "Thứ 4"
            case "4": return "Thứ 5"
            case "5": return "Thứ 6"
            case "6": return "Thứ 7"
            case "7": return "Chủ nhật"
            default: return w
        }
    }

    weekdayShortLabel(w: string) {
        switch (w) {
            case "1": return "T2"
            case "2": return "T3"
            case "3": return "T4"
            case "4": return "T5"
            case "5": return "T6"
            case "6": return "T7"
            case "7": return "CN"
            default: return w
        }
    }

    private cloneWeekdayPrices(p?: WeekdayPrices | null): WeekdayPrices {
        const src = p || ({} as any)
        return {
            "1": Number(src["1"] ?? 0),
            "2": Number(src["2"] ?? 0),
            "3": Number(src["3"] ?? 0),
            "4": Number(src["4"] ?? 0),
            "5": Number(src["5"] ?? 0),
            "6": Number(src["6"] ?? 0),
            "7": Number(src["7"] ?? 0),
        }
    }

    private isValidDm(dm: string): boolean {
        const s = (dm || "").trim()
        const m = /^(\d{2})\/(\d{2})$/.exec(s)
        if (!m) return false

        const day = Number(m[1])
        const month = Number(m[2])

        if (month < 1 || month > 12) return false
        if (day < 1 || day > 31) return false

        const maxDays = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 31
        if (day > maxDays) return false

        return true
    }

    private normalizeDm(dm: string): string {
        const s = (dm || "").trim()
        const m = /^(\d{1,2})\/(\d{1,2})$/.exec(s)
        if (!m) return s

        const dd = String(Number(m[1])).padStart(2, "0")
        const mm = String(Number(m[2])).padStart(2, "0")

        return `${dd}/${mm}`
    }

    private validateWeekdayPrices(p: WeekdayPrices): string | null {
        for (let i = 1; i <= 7; i++) {
            const k = String(i)
            const v = (p as any)?.[k]
            if (typeof v !== "number" || Number.isNaN(v) || v < 0) {
                return "Giá phải là số >= 0 và đủ 7 ngày"
            }
        }
        return null
    }

    priceText(p: number): string {
        if (p == null) return ""
        return `${p.toLocaleString("vi-VN")}đ`
    }

    loadPricing() {
        if (!this.listingId) return
        if (!this.canSetPrice) return

        this.pricingErr = ""
        this.pricingLoading = true
        this.cdr.markForCheck()

        this.listingsService.getPricing(this.listingId)
            .pipe(finalize(() => {
                this.pricingLoading = false
                this.cdr.markForCheck()
            }))
            .subscribe({
                next: (res: any) => {
                    this.pricing = res
                    this.cdr.markForCheck()
                },
                error: (e) => {
                    this.pricing = null
                    this.pricingErr = e?.error?.message || "Không tải được dữ liệu giá"
                    this.cdr.markForCheck()
                }
            })
    }

    refreshPricing() {
        if (!this.canSetPrice) return
        if (this.pricingLoading) return

        this.pricingLoading = true
        this.pricing = null

        setTimeout(() => {
            this.loadPricing()
        }, 300)
    }

    togglePricingExpand() {
        if (this.isDrawerMode) return
        this.pricingExpanded = !this.pricingExpanded
    }

    isPricingExpanded() {
        return this.isDrawerMode || this.pricingExpanded
    }

    get isDrawerMode(): boolean {
        return this.mode === "drawer"
    }

    toggleSeasonExpand(id: number) {
        if (!id) return
        if (this.seasonExpanded.has(id)) this.seasonExpanded.delete(id)
        else this.seasonExpanded.add(id)
    }

    isSeasonExpanded(id: number) {
        return this.seasonExpanded.has(id)
    }

    openEditDefaultDialog() {
        if (!this.canSetPrice) return
        this.pricingDialogErr = ""
        this.dialogMode = "EDIT_DEFAULT"
        this.editDefaultPrices = this.cloneWeekdayPrices(this.pricing?.defaultWeekdayPrices)
        this.cdr.markForCheck()
    }

    openCreateSeasonDialog() {
        if (!this.canSetPrice) return
        this.pricingDialogErr = ""
        this.dialogMode = "UPSERT_SEASON"
        this.upsertSeasonForm = {
            name: "",
            startDm: "",
            endDm: "",
            yearMode: "FOREVER",
            year: null,
            weekdayPrices: this.cloneWeekdayPrices(null),
        }
        this.cdr.markForCheck()
    }

    onYearModeChange() {
        if (this.upsertSeasonForm.yearMode === "ONE_YEAR") {
            this.upsertSeasonForm.year = this.currentYear
        } else {
            this.upsertSeasonForm.year = null
        }
    }

    openEditSeasonDialog(s: any) {
        if (!this.canSetPrice) return
        this.pricingDialogErr = ""
        this.dialogMode = "UPSERT_SEASON"
        this.upsertSeasonForm = {
            id: Number(s.id),
            name: String(s.name ?? "").trim(),
            startDm: String(s.startDm ?? ""),
            endDm: String(s.endDm ?? ""),
            yearMode: (s.yearMode === "ONE_YEAR" ? "ONE_YEAR" : "FOREVER"),
            year: s.yearMode === "ONE_YEAR" ? Number(s.year ?? new Date().getFullYear()) : null,
            weekdayPrices: this.cloneWeekdayPrices(s.weekdayPrices),
        }
        this.cdr.markForCheck()
    }

    closeDialog() {
        this.dialogMode = "NONE"
        this.pricingDialogErr = ""
        this.cdr.markForCheck()
    }

    private isSameWeekdayPrices(a: WeekdayPrices, b: WeekdayPrices): boolean {
        for (let i = 1; i <= 7; i++) {
            const k = String(i)
            if (Number(a[k] ?? 0) !== Number(b[k] ?? 0)) return false
        }
        return true
    }

    saveDefaultPrices() {
        if (!this.canSetPrice) return
        this.pricingDialogErr = ""

        const original = this.cloneWeekdayPrices(this.pricing?.defaultWeekdayPrices)

        if (this.isSameWeekdayPrices(original, this.editDefaultPrices)) {
            this.pricingDialogErr = "Chưa có thay đổi nào"
            this.cdr.markForCheck()
            return
        }

        const err = this.validateWeekdayPrices(this.editDefaultPrices)
        if (err) {
            this.pricingDialogErr = err
            this.cdr.markForCheck()
            return
        }

        const patch: Partial<WeekdayPrices> = {}
        for (let i = 1; i <= 7; i++) {
            const k = String(i) as keyof WeekdayPrices
            const nextVal = Number(this.editDefaultPrices[k] ?? 0)
            const oldVal = Number(original[k] ?? 0)
            if (nextVal !== oldVal) (patch as any)[k] = nextVal
        }

        if (Object.keys(patch).length === 0) {
            this.pricingDialogErr = "Chưa có thay đổi nào"
            this.cdr.markForCheck()
            return
        }

        this.pricingSaving = true
        this.cdr.markForCheck()

        this.listingsService
            .updateDefaultWeekdayPrices(this.listingId, patch as any)
            .pipe(finalize(() => {
                this.pricingSaving = false
                this.cdr.markForCheck()
            }))
            .subscribe({
                next: () => {
                    this.toast.emit("Đã cập nhật giá mặc định")
                    this.closeDialog()
                    this.loadPricing()
                    this.pricingChanged.emit()
                },
                error: (e) => {
                    this.pricingDialogErr = e?.error?.message || "Cập nhật giá mặc định thất bại"
                    this.cdr.markForCheck()
                }
            })
    }

    private buildWeekdayPricesPatch(
        before: WeekdayPrices | null | undefined,
        after: WeekdayPrices
    ): Partial<WeekdayPrices> {
        const b = before || ({} as any)
        const out: Partial<WeekdayPrices> = {}

        for (let i = 1; i <= 7; i++) {
            const k = String(i) as keyof WeekdayPrices
            const bv = Number((b as any)[k] ?? 0)
            const av = Number((after as any)[k] ?? 0)
            if (bv !== av) (out as any)[k] = av
        }

        return out
    }

    saveSeason() {
        if (!this.canSetPrice) return
        this.pricingDialogErr = ""

        const f = this.upsertSeasonForm

        f.startDm = this.normalizeDm(f.startDm)
        f.endDm = this.normalizeDm(f.endDm)

        if (!String(f.name || "").trim()) {
            this.pricingDialogErr = "Tên mùa không được trống"
            this.cdr.markForCheck()
            return
        }

        if (!this.isValidDm(f.startDm)) {
            this.pricingDialogErr = "Ngày bắt đầu phải có dạng ngày/tháng và hợp lệ"
            this.cdr.markForCheck()
            return
        }

        if (!this.isValidDm(f.endDm)) {
            this.pricingDialogErr = "Ngày kết thúc phải có dạng ngày/tháng và hợp lệ"
            this.cdr.markForCheck()
            return
        }

        if (f.yearMode === "ONE_YEAR") {
            if (!f.year || Number.isNaN(Number(f.year))) {
                this.pricingDialogErr = "Năm là bắt buộc khi chọn Một năm"
                this.cdr.markForCheck()
                return
            }
        } else {
            f.year = null
        }

        const err = this.validateWeekdayPrices(f.weekdayPrices)
        if (err) {
            this.pricingDialogErr = err
            this.cdr.markForCheck()
            return
        }

        if (!f.id) {
            const body: any = {
                name: String(f.name).trim(),
                startDm: f.startDm,
                endDm: f.endDm,
                yearMode: f.yearMode,
                year: f.yearMode === "ONE_YEAR" ? Number(f.year) : null,
                weekdayPrices: this.cloneWeekdayPrices(f.weekdayPrices),
            }

            this.pricingSaving = true
            this.cdr.markForCheck()

            this.listingsService.createSeasonRule(this.listingId, body)
                .pipe(finalize(() => {
                    this.pricingSaving = false
                    this.cdr.markForCheck()
                }))
                .subscribe({
                    next: () => {
                        this.toast.emit("Đã thêm mùa")
                        this.closeDialog()
                        this.refreshPricing()
                        this.pricingChanged.emit()
                    },
                    error: (e) => {
                        this.pricingDialogErr = e?.error?.message || "Lưu mùa thất bại"
                        this.cdr.markForCheck()
                    }
                })

            return
        }

        const before = (this.pricing?.seasons || []).find((x: any) => Number(x?.id) === Number(f.id))
        if (!before) {
            this.pricingDialogErr = "Không tìm thấy mùa"
            this.cdr.markForCheck()
            return
        }

        const patch: any = {}

        const nextName = String(f.name).trim()
        const beforeName = String(before?.name ?? "").trim()
        if (nextName !== beforeName) patch.name = nextName

        const beforeStartDm = String(before?.startDm ?? "").trim()
        const beforeEndDm = String(before?.endDm ?? "").trim()
        if (f.startDm !== beforeStartDm) patch.startDm = f.startDm
        if (f.endDm !== beforeEndDm) patch.endDm = f.endDm

        const nextYearMode = f.yearMode
        const beforeYearMode = (String(before?.yearMode ?? "FOREVER").toUpperCase() === "ONE_YEAR") ? "ONE_YEAR" : "FOREVER"
        if (nextYearMode !== beforeYearMode) patch.yearMode = nextYearMode

        const nextYear = nextYearMode === "ONE_YEAR" ? Number(f.year) : null
        const beforeYear = beforeYearMode === "ONE_YEAR" ? Number(before?.year ?? 0) : null

        if (nextYearMode === "ONE_YEAR") {
            if (patch.yearMode || nextYear !== beforeYear) patch.year = nextYear
        } else {
            if (patch.yearMode) patch.year = null
        }

        const beforeWp = this.cloneWeekdayPrices(before?.weekdayPrices || null)
        const wpPatch = this.buildWeekdayPricesPatch(beforeWp, this.cloneWeekdayPrices(f.weekdayPrices))
        if (Object.keys(wpPatch).length > 0) patch.weekdayPrices = wpPatch

        if (Object.keys(patch).length === 0) {
            this.pricingDialogErr = "Chưa có thay đổi nào"
            this.cdr.markForCheck()
            return
        }

        this.pricingSaving = true
        this.cdr.markForCheck()

        this.listingsService.updateSeasonRule(this.listingId, f.id, patch)
            .pipe(finalize(() => {
                this.pricingSaving = false
                this.cdr.markForCheck()
            }))
            .subscribe({
                next: () => {
                    this.toast.emit("Đã cập nhật mùa")
                    this.closeDialog()
                    this.refreshPricing()
                    this.pricingChanged.emit()
                },
                error: (e) => {
                    this.pricingDialogErr = e?.error?.message || "Lưu mùa thất bại"
                    this.cdr.markForCheck()
                }
            })
    }

    deleteSeason(seasonId: number) {
        if (!this.canSetPrice) return
        if (!seasonId) return
        if (!confirm("Xóa mùa này?")) return

        this.pricingErr = ""
        this.pricingSaving = true
        this.cdr.markForCheck()

        this.listingsService.deleteSeasonRule(this.listingId, seasonId)
            .pipe(finalize(() => {
                this.pricingSaving = false
                this.cdr.markForCheck()
            }))
            .subscribe({
                next: () => {
                    this.toast.emit("Đã xóa mùa")
                    this.loadPricing()
                    this.pricingChanged.emit()
                },
                error: (e) => {
                    this.pricingErr = e?.error?.message || "Xóa mùa thất bại"
                    this.cdr.markForCheck()
                }
            })
    }
}
