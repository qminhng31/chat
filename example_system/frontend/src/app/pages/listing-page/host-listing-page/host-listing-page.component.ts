import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, inject } from "@angular/core";
import { ActivatedRoute } from "@angular/router";
import { ElementRef, ViewChild } from '@angular/core';

import { ListingCalendarComponent } from "../../../shared/components/listing-page/calendar/calendar.component";

import {
    ListingsService,
    ListingRes,
} from "../../../services/listings.service";
import { FormsModule } from "@angular/forms";
import { ActivityLogComponent } from "../../../shared/components/listing-page/activity-log/activity-log.component";
import { ListingInfoComponent } from "../../../shared/components/listing-page/info/info.component";
import { ImgPreviewComponent } from "../../../shared/components/util/img-preview/img-preview.component";
import { SuccessToastComponent } from "../../../shared/components/util/success-toast/success-toast.component";
import { ListingPricingComponent } from "../../../shared/components/listing-page/pricing/pricing.component";
import { ListingMembersComponent } from "../../../shared/components/listing-page/members/members.component";
import { ListingRequestsComponent } from "../../../shared/components/listing-page/requests/requests.component";

@Component({
    standalone: true,
    imports: [CommonModule, FormsModule, SuccessToastComponent, ListingCalendarComponent, ListingRequestsComponent, ListingInfoComponent, ListingPricingComponent, ActivityLogComponent, ImgPreviewComponent, ListingMembersComponent],
    templateUrl: "./host-listing-page.component.html",
})

export class HostListingPageComponent {
    private route = inject(ActivatedRoute);
    private cdr = inject(ChangeDetectorRef);
    private listingsService = inject(ListingsService);

    @ViewChild("toast") successToastCmp?: SuccessToastComponent
    @ViewChild(ListingCalendarComponent) calendarCmp?: ListingCalendarComponent
    @ViewChild("activitySection") activitySection!: ElementRef<HTMLElement>
    @ViewChild(ActivityLogComponent) activityLogCmp?: ActivityLogComponent
    @ViewChild(ImgPreviewComponent) imgPreview?: ImgPreviewComponent


    listingId = Number(this.route.snapshot.paramMap.get("id") || 0);
    role = "HOST"

    ngOnInit() {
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

    // ===== MEMBERS =====
    openUserActivity(userCode: string) {
        this.scrollToActivity({ offset: 15 });
        this.activityLogCmp?.openUserActivity(userCode)
    }

    private getScrollContainer(): HTMLElement | null {
        const el = this.activitySection?.nativeElement;
        if (!el) return null;

        const main = el.closest("main") as HTMLElement | null;
        if (main && main.scrollHeight > main.clientHeight) return main;

        let p: HTMLElement | null = el.parentElement;
        while (p) {
            const st = window.getComputedStyle(p);
            const oy = st.overflowY;
            if (
                (oy === "auto" || oy === "scroll") &&
                p.scrollHeight > p.clientHeight
            )
                return p;
            p = p.parentElement;
        }

        return null;
    }

    private scrollToActivity(options?: { offset?: number }) {
        const offset = options?.offset ?? 12;

        requestAnimationFrame(() => {
            const el = this.activitySection?.nativeElement;
            if (!el) return;

            const sc = this.getScrollContainer();
            if (!sc) {
                const y = el.getBoundingClientRect().top + window.scrollY - offset;
                window.scrollTo({ top: y, behavior: "smooth" });
                return;
            }

            const elRect = el.getBoundingClientRect();
            const scRect = sc.getBoundingClientRect();

            const currentTop = sc.scrollTop;
            const delta = elRect.top - scRect.top;
            const targetTop = currentTop + delta - offset;

            sc.scrollTo({ top: targetTop, behavior: "smooth" });
        });
    }
}