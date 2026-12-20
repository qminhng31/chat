import { CommonModule } from "@angular/common"
import {
    ChangeDetectorRef,
    Component,
    ViewChild,
    inject,
} from "@angular/core"
import { ActivatedRoute } from "@angular/router"
import {
    finalize,
} from "rxjs"
import { FormsModule } from "@angular/forms"

import { ListingCalendarComponent } from "../../../shared/components/listing-page/calendar/calendar.component"

import {
    ListingsService,
    ListingRes,
} from "../../../services/listings.service"
import { ListingInfoComponent } from "../../../shared/components/listing-page/info/info.component"
import { ActivityLogComponent } from "../../../shared/components/listing-page/activity-log/activity-log.component"
import { ImgPreviewComponent } from "../../../shared/components/util/img-preview/img-preview.component"
import { SuccessToastComponent } from "../../../shared/components/util/success-toast/success-toast.component"
import { ListingPricingComponent } from "../../../shared/components/listing-page/pricing/pricing.component"
import { ListingMembersComponent } from "../../../shared/components/listing-page/members/members.component";

@Component({
    standalone: true,
    imports: [
        CommonModule,
        FormsModule,
        SuccessToastComponent,
        ListingCalendarComponent,
        ListingInfoComponent,
        ListingPricingComponent,
        ImgPreviewComponent,
        ListingMembersComponent
    ],
    templateUrl: "./manager-listing-page.component.html",
})
export class ManagerListingPageComponent {
    private route = inject(ActivatedRoute)
    private cdr = inject(ChangeDetectorRef)
    private listingsService = inject(ListingsService)

    @ViewChild("toast") successToastCmp?: SuccessToastComponent
    @ViewChild(ListingCalendarComponent) calendarCmp?: ListingCalendarComponent
    @ViewChild(ActivityLogComponent) activityLogCmp?: ActivityLogComponent
    @ViewChild(ImgPreviewComponent) imgPreview?: ImgPreviewComponent

    listingId = Number(this.route.snapshot.paramMap.get("id") || 0)
    role = "MANAGER"
    managerPermissions = {}

    ngOnInit() {
        this.loadPermissions()
        this.loadListing()
    }

    listing?: ListingRes & {
        primaryImageUrl?: string | null
        paymentInfoImageUrl?: string | null
    }

    loadListing() {
        if (!this.listingId) return

        this.listingsService.getListingInfo(this.listingId).subscribe({
            next: (res) => {
                this.listing = res
                this.cdr.markForCheck()
            },
            error: () => {
                this.listing = undefined
                this.cdr.markForCheck()
            },
        })
    }

    infoOpen = false

    // ===== GET PERMISSIONS =====
    canManageCalendar = false
    canOverrideConflict = false
    canSetPrice = false
    canManageBookingRequests = false
    canManageHoldRequests = false
    canManageAgents = false

    permLoading = false
    permErr = ""

    loadPermissions() {
        if (!this.listingId) return

        this.permErr = ""
        this.permLoading = true
        this.cdr.markForCheck()

        this.listingsService
            .getPermissions(this.listingId)
            .pipe(
                finalize(() => {
                    this.permLoading = false
                    this.cdr.markForCheck()
                })
            )
            .subscribe({
                next: (res: any) => {
                    const p = res?.permissions || res || {}

                    this.canManageCalendar = !!p.canManageCalendar
                    this.canOverrideConflict = !!p.canOverrideConflict
                    this.canSetPrice = !!p.canSetPrice
                    this.canManageBookingRequests = !!p.canManageBookingRequests
                    this.canManageHoldRequests = !!p.canManageHoldRequests
                    this.canManageAgents = !!p.canManageAgents

                    this.managerPermissions = {
                        canManageCalendar: this.canManageCalendar,
                        canOverrideConflict: this.canOverrideConflict,
                        canSetPrice: this.canSetPrice,
                        canManageBookingRequests: this.canManageBookingRequests,
                        canManageHoldRequests: this.canManageHoldRequests,
                        canManageAgents: this.canManageAgents,
                    }

                    this.cdr.markForCheck()
                },
                error: (e) => {
                    // không phải manager hoặc lỗi
                    this.canManageCalendar = false
                    this.canOverrideConflict = false
                    this.canSetPrice = false
                    this.canManageBookingRequests = false
                    this.canManageHoldRequests = false
                    this.canManageAgents = false

                    this.permErr = e?.error?.message || "Không tải được quyền"
                    this.cdr.markForCheck()
                },
            })
    }

    /** ====== REFRESH ====== */
    refreshCalendar() {
        this.calendarCmp?.refreshCalendar()
    }

    refreshActivity() {
        this.activityLogCmp?.refreshActivity()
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

    // ===== PRICING =====
    pricingOpen = false

    onPricingChanged() {
        this.activityLogCmp?.refreshActivity()
        this.refreshCalendar()
    }
}