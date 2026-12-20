import { CommonModule } from "@angular/common"
import { ChangeDetectorRef, Component, ViewChild, inject } from "@angular/core"
import { ActivatedRoute } from "@angular/router"
import { FormBuilder, ReactiveFormsModule, Validators } from "@angular/forms"

import { ListingCalendarComponent } from "../../../shared/components/listing-page/calendar/calendar.component"
import {
    ListingsService,
    ListingRes,
} from "../../../services/listings.service"
import { FormsModule } from "@angular/forms"
import { ListingInfoComponent } from "../../../shared/components/listing-page/info/info.component"
import { ImgPreviewComponent } from "../../../shared/components/util/img-preview/img-preview.component"
import { SuccessToastComponent } from "../../../shared/components/util/success-toast/success-toast.component"
import { DateRangePickerComponent } from "../../../shared/components/util/date-range-picker/date-range-picker.component"
import { RequestsService } from "../../../services/requests.service"

type PriceChangeDialogData = {
    input: {
        totalPrice: number
        depositAmount: number
        depositPercent: number
    }
    current: {
        totalPrice: number
        depositAmount: number
        depositPercent: number
    }
    changedFields: {
        totalPrice: boolean
        depositAmount: boolean
        depositPercent: boolean
    }
}

@Component({
    standalone: true,
    imports: [
        CommonModule,
        ReactiveFormsModule,
        FormsModule,
        SuccessToastComponent,
        ListingCalendarComponent,
        ListingInfoComponent,
        ImgPreviewComponent,
        DateRangePickerComponent,
    ],
    templateUrl: "./agent-listing-page.component.html",
})
export class AgentListingPageComponent {
    private route = inject(ActivatedRoute)
    private listingsService = inject(ListingsService)
    private requestsService = inject(RequestsService)
    private fb = inject(FormBuilder)
    private cdr = inject(ChangeDetectorRef)

    @ViewChild("toast") successToastCmp?: SuccessToastComponent
    @ViewChild(ListingCalendarComponent) calendarCmp?: ListingCalendarComponent
    @ViewChild(ListingInfoComponent) listingInfoCmp?: ListingInfoComponent
    @ViewChild(ImgPreviewComponent) imgPreview?: ImgPreviewComponent

    listingId = Number(this.route.snapshot.paramMap.get("id") || 0)
    role = "AGENT"

    ngOnInit() {
        this.loadListing()
    }

    listing?: ListingRes & {
        primaryImageUrl?: string | null
        paymentInfoImageUrl?: string | null
    }

    private getMaxGuestCount(): number | null {
        const n = Number(this.listing?.capacity ?? null)
        return Number.isFinite(n) && n > 0 ? n : null
    }

    private syncGuestCountValidator() {
        const control = this.bookingForm.get("guestCount")
        if (!control) return

        const maxGuestCount = this.getMaxGuestCount()

        const validators = [Validators.required, Validators.min(1)]
        if (maxGuestCount != null) {
            validators.push(Validators.max(maxGuestCount))
        }

        control.setValidators(validators)
        control.updateValueAndValidity({ emitEvent: false })
    }

    loadListing() {
        if (!this.listingId) return

        this.listingsService.getListingInfo(this.listingId).subscribe({
            next: (res) => {
                this.listing = res
                this.syncGuestCountValidator()
                this.cdr.markForCheck()
            },
            error: () => {
                this.listing = undefined
                this.syncGuestCountValidator()
                this.cdr.markForCheck()
            },
        })
    }

    infoOpen = false

    /** ====== REFRESH ====== */
    refreshCalendar() {
        this.calendarCmp?.refreshCalendar()
    }

    // ===== SUCCESS TOAST =====
    showSuccess(msg: string) {
        this.successToastCmp?.show(msg)
    }

    clearSuccess() {
        this.successToastCmp?.clear()
    }

    // ===== IMG PREVIEW =====
    openPreview(url: string) {
        this.imgPreview?.open(url)
    }

    closePreview() {
        this.imgPreview?.close()
    }

    // ===== REQUEST FORMS =====
    loadingBooking = false
    loadingHold = false

    bookingErrorMsg = ""
    holdErrorMsg = ""

    bookingNightCount = 0
    bookingTotalPrice: number | null = null
    bookingDepositAmount: number | null = null
    bookingDepositPercent = 0
    bookingPriceLoading = false
    bookingPriceErrorMsg = ""
    private bookingPriceReqId = 0

    holdNightCount = 0
    holdTotalPrice: number | null = null
    holdDepositAmount: number | null = null
    holdDepositPercent = 0
    holdPriceLoading = false
    holdPriceErrorMsg = ""
    private holdPriceReqId = 0

    priceChangeDialogOpen = false
    priceChangeData: PriceChangeDialogData | null = null
    priceChangeKind: "BOOKING" | "HOLD" | null = null

    bookingForm = this.fb.group({
        dateFrom: ["", Validators.required],
        dateTo: ["", Validators.required],
        guestName: ["", Validators.required],
        guestPhone: ["", Validators.required],
        guestCount: [null as number | null, [Validators.required, Validators.min(1)]],
        note: [""],
    })

    holdForm = this.fb.group({
        dateFrom: ["", Validators.required],
        dateTo: ["", Validators.required],
        note: [""],
    })

    onBookingRangeChange(range: { from: string | null; to: string | null }) {
        this.closePriceChangeDialog()

        this.bookingForm.patchValue({
            dateFrom: range.from || "",
            dateTo: range.to || "",
        })

        this.updateBookingNightCount()

        if (range.from && range.to) {
            this.recalculateBookingAmounts()
        } else {
            this.resetBookingComputedAmounts()
        }

        this.cdr.markForCheck()
    }

    onHoldRangeChange(range: { from: string | null; to: string | null }) {
        this.closePriceChangeDialog()

        this.holdForm.patchValue({
            dateFrom: range.from || "",
            dateTo: range.to || "",
        })

        this.updateHoldNightCount()

        if (range.from && range.to) {
            this.recalculateHoldAmounts()
        } else {
            this.resetHoldComputedAmounts()
        }

        this.cdr.markForCheck()
    }

    private updateBookingNightCount() {
        const from = String(this.bookingForm.get("dateFrom")?.value || "").trim()
        const to = String(this.bookingForm.get("dateTo")?.value || "").trim()

        if (!from || !to || to <= from) {
            this.bookingNightCount = 0
            return
        }

        const fromDate = new Date(from + "T00:00:00")
        const toDate = new Date(to + "T00:00:00")

        const diff = Math.round((toDate.getTime() - fromDate.getTime()) / 86400000)
        this.bookingNightCount = diff > 0 ? diff : 0
    }

    private updateHoldNightCount() {
        const from = String(this.holdForm.get("dateFrom")?.value || "").trim()
        const to = String(this.holdForm.get("dateTo")?.value || "").trim()

        if (!from || !to || to <= from) {
            this.holdNightCount = 0
            return
        }

        const fromDate = new Date(from + "T00:00:00")
        const toDate = new Date(to + "T00:00:00")

        const diff = Math.round((toDate.getTime() - fromDate.getTime()) / 86400000)
        this.holdNightCount = diff > 0 ? diff : 0
    }

    formatMoney(v: number | null | undefined): string {
        const n = Number(v ?? 0)
        if (!Number.isFinite(n)) return "0"
        return n.toLocaleString("vi-VN")
    }

    private resetBookingComputedAmounts() {
        this.bookingTotalPrice = null
        this.bookingDepositAmount = null
        this.bookingPriceLoading = false
        this.bookingPriceErrorMsg = ""
        this.cdr.markForCheck()
    }

    private resetHoldComputedAmounts() {
        this.holdTotalPrice = null
        this.holdDepositAmount = null
        this.holdPriceLoading = false
        this.holdPriceErrorMsg = ""
        this.cdr.markForCheck()
    }

    private loadBookingDepositPercent(): Promise<number> {
        if (!this.listingId) return Promise.resolve(0)

        return new Promise((resolve) => {
            this.listingsService.getListingInfo(this.listingId).subscribe({
                next: (res) => {
                    const percent = Number(res?.bookingDepositPercent ?? 0)
                    this.bookingDepositPercent = Number.isFinite(percent) ? percent : 0
                    this.cdr.markForCheck()
                    resolve(this.bookingDepositPercent)
                },
                error: () => {
                    this.bookingDepositPercent = 0
                    this.cdr.markForCheck()
                    resolve(0)
                },
            })
        })
    }

    private loadHoldDepositPercent(): Promise<number> {
        if (!this.listingId) return Promise.resolve(0)

        return new Promise((resolve) => {
            this.listingsService.getListingInfo(this.listingId).subscribe({
                next: (res) => {
                    const percent = Number(res?.holdDepositPercent ?? 0)
                    this.holdDepositPercent = Number.isFinite(percent) ? percent : 0
                    this.cdr.markForCheck()
                    resolve(this.holdDepositPercent)
                },
                error: () => {
                    this.holdDepositPercent = 0
                    this.cdr.markForCheck()
                    resolve(0)
                },
            })
        })
    }

    private async recalculateBookingAmounts() {
        const dateFrom = String(this.bookingForm.get("dateFrom")?.value || "").trim()
        const dateTo = String(this.bookingForm.get("dateTo")?.value || "").trim()

        this.bookingPriceErrorMsg = ""

        if (!dateFrom || !dateTo) {
            this.resetBookingComputedAmounts()
            return
        }

        if (dateTo <= dateFrom) {
            this.bookingTotalPrice = null
            this.bookingDepositAmount = null
            this.bookingPriceLoading = false
            this.bookingPriceErrorMsg = "Ngày trả nhà phải sau ngày nhận nhà"
            this.cdr.markForCheck()
            return
        }

        const reqId = ++this.bookingPriceReqId

        this.bookingPriceLoading = true
        this.bookingTotalPrice = null
        this.bookingDepositAmount = null
        this.bookingPriceErrorMsg = ""
        this.cdr.markForCheck()

        const percent = await this.loadBookingDepositPercent()

        if (reqId !== this.bookingPriceReqId) return

        this.listingsService.getListingCalendar(this.listingId, dateFrom, dateTo).subscribe({
            next: (res) => {
                if (reqId !== this.bookingPriceReqId) return

                const items = Array.isArray(res?.items) ? res.items : []

                const chargeableItems = items.filter((item) => {
                    const day = String(item?.date || "").trim()
                    return !!day && day >= dateFrom && day < dateTo
                })

                const total = chargeableItems.reduce((sum, item) => {
                    const price = Number(item?.price ?? 0)
                    return sum + (Number.isFinite(price) ? price : 0)
                }, 0)

                const deposit = Math.round(total * percent / 100)

                this.bookingDepositPercent = percent
                this.bookingTotalPrice = total
                this.bookingDepositAmount = deposit
                this.bookingPriceLoading = false
                this.bookingPriceErrorMsg = ""
                this.cdr.markForCheck()
            },
            error: (e) => {
                if (reqId !== this.bookingPriceReqId) return

                this.bookingTotalPrice = null
                this.bookingDepositAmount = null
                this.bookingPriceLoading = false
                this.bookingPriceErrorMsg = e?.error?.message || "Không thể tính tổng tiền"
                this.cdr.markForCheck()
            },
        })
    }

    private async recalculateHoldAmounts() {
        const dateFrom = String(this.holdForm.get("dateFrom")?.value || "").trim()
        const dateTo = String(this.holdForm.get("dateTo")?.value || "").trim()

        this.holdPriceErrorMsg = ""

        if (!dateFrom || !dateTo) {
            this.resetHoldComputedAmounts()
            return
        }

        if (dateTo <= dateFrom) {
            this.holdTotalPrice = null
            this.holdDepositAmount = null
            this.holdPriceLoading = false
            this.holdPriceErrorMsg = "Ngày kết thúc phải sau ngày bắt đầu"
            this.cdr.markForCheck()
            return
        }

        const reqId = ++this.holdPriceReqId

        this.holdPriceLoading = true
        this.holdTotalPrice = null
        this.holdDepositAmount = null
        this.holdPriceErrorMsg = ""
        this.cdr.markForCheck()

        const percent = await this.loadHoldDepositPercent()

        if (reqId !== this.holdPriceReqId) return

        this.listingsService.getListingCalendar(this.listingId, dateFrom, dateTo).subscribe({
            next: (res) => {
                if (reqId !== this.holdPriceReqId) return

                const items = Array.isArray(res?.items) ? res.items : []

                const chargeableItems = items.filter((item) => {
                    const day = String(item?.date || "").trim()
                    return !!day && day >= dateFrom && day < dateTo
                })

                const total = chargeableItems.reduce((sum, item) => {
                    const price = Number(item?.price ?? 0)
                    return sum + (Number.isFinite(price) ? price : 0)
                }, 0)

                const deposit = Math.round(total * percent / 100)

                this.holdDepositPercent = percent
                this.holdTotalPrice = total
                this.holdDepositAmount = deposit
                this.holdPriceLoading = false
                this.holdPriceErrorMsg = ""
                this.cdr.markForCheck()
            },
            error: (e) => {
                if (reqId !== this.holdPriceReqId) return

                this.holdTotalPrice = null
                this.holdDepositAmount = null
                this.holdPriceLoading = false
                this.holdPriceErrorMsg = e?.error?.message || "Không thể tính tổng tiền"
                this.cdr.markForCheck()
            },
        })
    }

    openPriceChangeDialog(kind: "BOOKING" | "HOLD", data: PriceChangeDialogData) {
        this.priceChangeKind = kind
        this.priceChangeData = data
        this.priceChangeDialogOpen = true
        this.cdr.markForCheck()
    }

    closePriceChangeDialog() {
        this.priceChangeKind = null
        this.priceChangeData = null
        this.priceChangeDialogOpen = false
        this.cdr.markForCheck()
    }

    resetBookingForm() {
        this.bookingErrorMsg = ""
        this.closePriceChangeDialog()
        this.bookingForm.reset({
            dateFrom: "",
            dateTo: "",
            guestName: "",
            guestPhone: "",
            guestCount: null,
            note: "",
        })
        this.resetBookingComputedAmounts()
        this.bookingNightCount = 0
        this.cdr.markForCheck()
    }

    resetHoldForm() {
        this.holdErrorMsg = ""
        this.closePriceChangeDialog()
        this.holdForm.reset({
            dateFrom: "",
            dateTo: "",
            note: "",
        })
        this.resetHoldComputedAmounts()
        this.holdNightCount = 0
        this.cdr.markForCheck()
    }

    private cleanOptionalString(v: any): string | undefined {
        const s = String(v ?? "").trim()
        return s ? s : undefined
    }

    private doSubmitBooking(confirmPriceChange = false) {
        this.clearSuccess()
        this.bookingErrorMsg = ""

        if (this.loadingBooking) return

        if (this.bookingForm.invalid) {
            this.bookingForm.markAllAsTouched()
            return
        }

        const maxGuestCount = this.getMaxGuestCount()
        const guestCount = Number(this.bookingForm.get("guestCount")?.value || 0)

        if (maxGuestCount != null && guestCount > maxGuestCount) {
            this.bookingErrorMsg = `Số khách không được vượt quá sức chứa ${maxGuestCount} người`
            this.cdr.markForCheck()
            return
        }

        if (this.bookingTotalPrice == null || this.bookingDepositAmount == null) {
            this.bookingErrorMsg = "Chưa tính được tổng tiền và khoản cọc"
            this.cdr.markForCheck()
            return
        }

        const v = this.bookingForm.getRawValue()

        const payload = {
            dateFrom: String(v.dateFrom || ""),
            dateTo: String(v.dateTo || ""),
            guestName: this.cleanOptionalString(v.guestName) || "",
            guestPhone: this.cleanOptionalString(v.guestPhone) || "",
            guestCount: Number(v.guestCount || 0),
            totalPrice: this.bookingTotalPrice,
            depositPercent: this.bookingDepositPercent,
            depositAmount: this.bookingDepositAmount,
            note: this.cleanOptionalString(v.note),
            confirmPriceChange,
        }

        this.loadingBooking = true
        this.cdr.markForCheck()

        this.requestsService.submitBookingRequest(this.listingId, payload).subscribe({
            next: (res) => {
                this.loadingBooking = false
                this.closePriceChangeDialog()
                this.showSuccess(res?.message || "Gửi yêu cầu thành công")
                this.resetBookingForm()
                this.refreshCalendar()
                this.cdr.markForCheck()
            },
            error: (e) => {
                this.loadingBooking = false

                const code = e?.error?.code

                if (code === "PRICE_CHANGED" && e?.error?.data) {
                    this.openPriceChangeDialog("BOOKING", e.error.data as PriceChangeDialogData)
                    this.cdr.markForCheck()
                    return
                }

                this.bookingErrorMsg =
                    e?.error?.message || "Không thể gửi yêu cầu, vui lòng thử lại"
                this.cdr.markForCheck()
            },
        })
    }

    submitBooking() {
        this.doSubmitBooking(false)
    }

    private doSubmitHold(confirmPriceChange = false) {
        this.clearSuccess()
        this.holdErrorMsg = ""

        if (this.loadingHold) return

        if (this.holdForm.invalid) {
            this.holdForm.markAllAsTouched()
            return
        }

        if (this.holdTotalPrice == null || this.holdDepositAmount == null) {
            this.holdErrorMsg = "Chưa tính được tổng tiền và khoản cọc"
            this.cdr.markForCheck()
            return
        }

        const v = this.holdForm.getRawValue()

        const payload = {
            dateFrom: String(v.dateFrom || ""),
            dateTo: String(v.dateTo || ""),
            totalPrice: this.holdTotalPrice,
            depositPercent: this.holdDepositPercent,
            depositAmount: this.holdDepositAmount,
            note: this.cleanOptionalString(v.note),
            confirmPriceChange,
        }

        this.loadingHold = true
        this.cdr.markForCheck()

        this.requestsService.submitHoldRequest(this.listingId, payload).subscribe({
            next: (res) => {
                this.loadingHold = false
                this.closePriceChangeDialog()
                this.showSuccess(res?.message || "Gửi yêu cầu thành công")
                this.resetHoldForm()
                this.refreshCalendar()
                this.cdr.markForCheck()
            },
            error: (e) => {
                this.loadingHold = false

                const code = e?.error?.code

                if (code === "PRICE_CHANGED" && e?.error?.data) {
                    this.openPriceChangeDialog("HOLD", e.error.data as PriceChangeDialogData)
                    this.cdr.markForCheck()
                    return
                }

                this.holdErrorMsg =
                    e?.error?.message || "Không thể gửi yêu cầu, vui lòng thử lại"
                this.cdr.markForCheck()
            },
        })
    }

    submitHold() {
        this.doSubmitHold(false)
    }

    confirmPriceChanged() {
        if (!this.priceChangeDialogOpen || !this.priceChangeData || !this.priceChangeKind) return

        if (this.priceChangeKind === "BOOKING") {
            this.bookingTotalPrice = this.priceChangeData.current.totalPrice
            this.bookingDepositAmount = this.priceChangeData.current.depositAmount
            this.bookingDepositPercent = this.priceChangeData.current.depositPercent
            this.cdr.markForCheck()
            this.doSubmitBooking(true)
            return
        }

        this.holdTotalPrice = this.priceChangeData.current.totalPrice
        this.holdDepositAmount = this.priceChangeData.current.depositAmount
        this.holdDepositPercent = this.priceChangeData.current.depositPercent
        this.cdr.markForCheck()
        this.doSubmitHold(true)
    }
}