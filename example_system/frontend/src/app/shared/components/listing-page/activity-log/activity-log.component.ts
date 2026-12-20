import { CommonModule } from "@angular/common"
import {
    ChangeDetectorRef,
    Component,
    ElementRef,
    EventEmitter,
    Input,
    OnChanges,
    OnDestroy,
    OnInit,
    Output,
    SimpleChanges,
    ViewChild,
    inject,
} from "@angular/core"
import { FormsModule } from "@angular/forms"
import {
    Subject,
    catchError,
    debounceTime,
    of,
    switchMap,
    takeUntil,
    tap,
} from "rxjs"

import { mapActivityDetail } from "./activity-detail.mapper"
import { MediaService } from "../../../../services/media.service"
import {
    ActivityDetailLine,
    ActivityRow,
    ActivitySearchField,
    GetActivityRes,
    ListingsService,
} from "../../../../services/listings.service"

@Component({
    standalone: true,
    selector: "app-activity-log",
    imports: [CommonModule, FormsModule],
    templateUrl: "./activity-log.component.html",
})
export class ActivityLogComponent implements OnInit, OnDestroy {
    private listingsService = inject(ListingsService)
    private mediaService = inject(MediaService)
    private cdr = inject(ChangeDetectorRef)

    private activitySearch$ = new Subject<void>()
    private destroy$ = new Subject<void>()

    @ViewChild("activitySection") activitySection?: ElementRef<HTMLElement>

    @Input({ required: true }) listingId!: number

    @Output() preview = new EventEmitter<string>()

    activityLoading = false
    activityReloading = false
    activityErr = ""

    activity: ActivityRow[] = []
    activityShowDetails = false
    activityExpanded = new Set<number>()

    activityPage = 1
    activityPageSize = 5
    activityPageSizeOptions: number[] = [5, 10, 20, 50, 100]
    activityTotal = 0

    activityKeyword = ""
    activityScope: ActivitySearchField = "all"
    activityFromDate = ""
    activityToDate = ""
    activityShowDateRange = false
    activityDateRangeLabel = ""

    activityHoveredRowKey: number | null = null
    activityHoveredButtonKey: number | null = null

    presignedMap: Record<string, string> = {}
    presignLoading = new Set<string>()

    get activityTotalPages(): number {
        return Math.max(
            1,
            Math.ceil((this.activityTotal || 0) / this.activityPageSize)
        )
    }

    ngOnInit() {
        this.loadActivity()
        this.triggerActivitySearch()
    }

    ngOnDestroy() {
        this.destroy$.next()
        this.destroy$.complete()
    }

    refreshActivity() {
        this.activityExpanded.clear()
        this.activity = []
        this.activityLoading = true
        this.activityReloading = true
        this.cdr.markForCheck()

        setTimeout(() => {
            this.activityReloading = false
            this.triggerActivitySearch()
        }, 300)
    }

    submitActivitySearch() {
        this.activityExpanded.clear()
        this.activityPage = 1
        this.triggerActivitySearch()
    }

    clearActivityFilters() {
        this.activityKeyword = ""
        this.activityScope = "all"
        this.activityFromDate = ""
        this.activityToDate = ""
        this.activityShowDateRange = false
        this.setActivityDateRangeLabel()
        this.submitActivitySearch()
    }

    onActivityChangePageSize(n: number) {
        this.activityPageSize = Number(n) || 5
        this.activityPage = 1
        this.activityExpanded.clear()
        this.triggerActivitySearch()
    }

    goActivityPrev() {
        if (this.activityPage <= 1) return
        this.activityPage--
        this.activityExpanded.clear()
        this.triggerActivitySearch()
    }

    goActivityNext() {
        if (this.activityPage >= this.activityTotalPages) return
        this.activityPage++
        this.activityExpanded.clear()
        this.triggerActivitySearch()
    }

    onActivityToggleDetails() {
        this.activityExpanded.clear()
    }

    openUserActivity(userCode: string) {
        this.activityScope = "actorCode"
        this.activityKeyword = String(userCode || "").trim()
        this.activityFromDate = ""
        this.activityToDate = ""
        this.setActivityDateRangeLabel()
        this.submitActivitySearch()
    }

    toggleActivityDateRange() {
        this.activityShowDateRange = !this.activityShowDateRange
    }

    applyActivityDateRange() {
        this.activityShowDateRange = false
        this.setActivityDateRangeLabel()
        this.submitActivitySearch()
    }

    clearActivityDateRange() {
        this.activityFromDate = ""
        this.activityToDate = ""
        this.activityShowDateRange = false
        this.setActivityDateRangeLabel()
        this.submitActivitySearch()
    }

    private formatDateLabel(value: string): string {
        if (!value) return ""

        const [y, m, d] = value.split("-")
        if (!y || !m || !d) return value

        return `${d}/${m}/${y}`
    }

    setActivityDateRangeLabel(): void {
        const from = this.formatDateLabel(this.activityFromDate)
        const to = this.formatDateLabel(this.activityToDate)
        if (from && to) {
            this.activityDateRangeLabel = `${from} - ${to}`
        }
        else if (from) {
            this.activityDateRangeLabel = `Từ ${from}`
        }
        else if (to) {
            this.activityDateRangeLabel = `Đến hết ${to}`
        }
        else {
            this.activityDateRangeLabel = ""
        }
    }

    toggleActivityDetailRow(row: ActivityRow, idx: number) {
        const key = Number(row.id ?? idx)

        if (this.activityExpanded.has(key)) {
            this.activityExpanded.delete(key)
            return
        }

        this.activityExpanded.add(key)
    }

    toggleActivityRowDetail(row: ActivityRow, idx: number) {
        if (this.activityShowDetails) return
        this.toggleActivityDetailRow(row, idx)
    }

    isActivityRowExpanded(row: ActivityRow, idx: number) {
        const key = Number(row.id ?? idx)
        return this.activityExpanded.has(key)
    }

    outputPreview(url: string | null) {
        if (!url) return
        this.preview.emit(url)
    }

    getActorRoleLabel(role: string | null | undefined): string {
        const normalized = String(role || "").trim().toUpperCase()

        switch (normalized) {
            case "ADMIN":
                return "Quản trị viên"
            case "HOST":
                return "Chủ nhà"
            case "MANAGER":
                return "Quản lý"
            case "AGENT":
                return "Đại lý"
            default:
                return String(role || "").trim()
        }
    }

    private triggerActivitySearch() {
        this.activitySearch$.next()
    }

    private ensurePresign(key: string) {
        if (!key) return
        if (this.presignedMap[key]) return
        if (this.presignLoading.has(key)) return

        this.presignLoading.add(key)

        this.mediaService.presign(key).subscribe({
            next: (r) => {
                this.presignedMap[key] = r.url
                this.presignLoading.delete(key)
                this.cdr.markForCheck()
            },
            error: () => {
                this.presignLoading.delete(key)
                this.cdr.markForCheck()
            },
        })
    }

    private formatActivityDetail(row: ActivityRow): ActivityDetailLine[] {
        const ret = mapActivityDetail({
            action: row.action,
            detail: row.detail,
        })

        for (const line of ret) {
            if (line.level !== -1) continue

            const key = String(line.text || "").trim()
            if (key) this.ensurePresign(key)
        }

        return ret
    }

    private loadActivity() {
        this.activitySearch$
            .pipe(
                debounceTime(10),
                tap(() => {
                    this.activityErr = ""
                    this.activityLoading = true
                    this.cdr.markForCheck()
                }),
                switchMap(() =>
                    this.listingsService
                        .getActivity(this.listingId, {
                            page: this.activityPage,
                            limit: this.activityPageSize,
                            search: this.activityKeyword,
                            searchField: this.activityScope,
                            fromDate: this.activityFromDate,
                            toDate: this.activityToDate,
                        })
                        .pipe(
                            catchError((err) => {
                                this.activityErr =
                                    err?.error?.message ||
                                    "Không tải được lịch sử hành động"

                                return of({
                                    listingId: this.listingId,
                                    page: this.activityPage,
                                    limit: this.activityPageSize,
                                    total: 0,
                                    items: [],
                                } as GetActivityRes)
                            })
                        )
                ),
                takeUntil(this.destroy$)
            )
            .subscribe((res: GetActivityRes) => {
                this.activity = (res.items || []).map((r) => ({
                    ...r,
                    actorRoleOnListing: r.actorRoleOnListing ?? null,
                    detailLines: this.formatActivityDetail(r),
                }))

                this.activityTotal = Number(res?.total ?? 0)
                this.activityLoading = false
                this.activityReloading = false
                this.cdr.markForCheck()
            })
    }
}