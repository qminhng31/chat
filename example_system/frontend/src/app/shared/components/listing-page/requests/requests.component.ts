import { CommonModule, DatePipe, DecimalPipe } from "@angular/common"
import {
    ChangeDetectorRef,
    Component,
    Input,
    OnDestroy,
    OnInit,
    inject,
} from "@angular/core"
import { FormsModule } from "@angular/forms"
import {
    Subject,
    catchError,
    debounceTime,
    finalize,
    of,
    switchMap,
    takeUntil,
    tap,
} from "rxjs"
import {
    GetRequestsRes,
    RequestItemDto,
    RequestStatus,
    RequestType,
    RequestsService,
} from "../../../../services/requests.service"

type StatusFilter = RequestStatus | ""
type TypeFilter = RequestType | ""
type RequestListItem = RequestItemDto & { remainingTimeLabel: string }

@Component({
    selector: "app-listing-requests",
    standalone: true,
    imports: [CommonModule, FormsModule, DatePipe, DecimalPipe],
    templateUrl: "./requests.component.html",
})
export class ListingRequestsComponent implements OnInit, OnDestroy {
    private requestsService = inject(RequestsService)
    private cdr = inject(ChangeDetectorRef)

    @Input({ required: true }) listingId!: number

    loading = false
    reloading = false
    err = ""

    keyword = ""
    statusFilter: StatusFilter = ""
    typeFilter: TypeFilter = ""

    page = 1
    pageSizeOptions: number[] = [5, 10, 20, 50, 100]
    limit = 5
    total = 0

    canViewBookingRequests = false
    canViewHoldRequests = false

    items: RequestListItem[] = []
    expandedIds = new Set<number>()
    showDetails = false

    hoveredRowId: number | null = null
    hoveredButtonId: number | null = null

    private requestsSearch$ = new Subject<void>()
    private destroy$ = new Subject<void>()

    get totalPages(): number {
        return Math.max(1, Math.ceil((this.total || 0) / this.limit))
    }

    get visibleTypeOptions(): Array<{ value: TypeFilter; label: string }> {
        const out: Array<{ value: TypeFilter; label: string }> = [
            { value: "", label: "Tất cả loại" },
        ]

        if (this.canViewBookingRequests) {
            out.push({ value: "BOOKING", label: "Đặt phòng" })
        }

        if (this.canViewHoldRequests) {
            out.push({ value: "DEPOSIT_HOLD", label: "Giữ lịch" })
        }

        return out
    }

    ngOnInit() {
        this.loadRequests()
        this.triggerRequestsSearch()
    }

    ngOnDestroy() {
        this.destroy$.next()
        this.destroy$.complete()
    }

    onToggleDetails() {
        this.expandedIds.clear()
    }

    applyFilters() {
        this.expandedIds.clear()
        this.page = 1
        this.triggerRequestsSearch()
    }

    clearFilters() {
        this.keyword = ""
        this.statusFilter = ""
        this.typeFilter = ""
        this.page = 1
        this.expandedIds.clear()
        this.triggerRequestsSearch()
    }

    onLimitChange(value: string | number) {
        const next = Number(value)
        if (!Number.isFinite(next) || next <= 0) {
            return
        }

        this.limit = next
        this.page = 1
        this.expandedIds.clear()
        this.triggerRequestsSearch()
    }

    prevPage() {
        if (this.page <= 1 || this.loading) {
            return
        }

        this.page--
        this.expandedIds.clear()
        this.triggerRequestsSearch()
    }

    nextPage() {
        if (this.page >= this.totalPages || this.loading) {
            return
        }

        this.page++
        this.expandedIds.clear()
        this.triggerRequestsSearch()
    }

    refreshRequests() {
        this.expandedIds.clear()
        this.items = []
        this.loading = true
        this.reloading = true
        this.cdr.markForCheck()

        setTimeout(() => {
            this.reloading = false
            this.triggerRequestsSearch()
        }, 300)
    }

    toggleRowDetail(item: RequestItemDto) {
        if (this.showDetails) {
            return
        }

        this.toggleExpanded(item.id)
    }

    isExpanded(requestId: number) {
        return this.expandedIds.has(requestId)
    }

    toggleExpanded(requestId: number) {
        if (this.expandedIds.has(requestId)) {
            this.expandedIds.delete(requestId)
        } else {
            this.expandedIds.add(requestId)
        }
    }

    trackByRequestId(_: number, item: RequestItemDto) {
        return item.id
    }

    getRequestTypeLabel(type: RequestType) {
        return type === "BOOKING" ? "Đặt lịch" : "Giữ lịch"
    }

    getStatusLabel(status: RequestStatus) {
        switch (status) {
            case "PENDING":
                return "Chờ xử lý"
            case "APPROVED":
                return "Đã duyệt"
            case "REJECTED":
                return "Đã từ chối"
            case "CANCELLED":
                return "Đã hủy"
            case "EXPIRED":
                return "Hết hạn"
            default:
                return status
        }
    }

    getStatusClass(status: RequestStatus) {
        switch (status) {
            case "PENDING":
                return "text-amber-400"
            case "APPROVED":
                return "text-green-500"
            case "REJECTED":
                return "text-red-600"
            case "CANCELLED":
                return "text-gray-700"
            case "EXPIRED":
                return "text-slate-700"
            default:
                return "text-gray-700"
        }
    }

    formatYmd(value: string | null | undefined) {
        if (!value) {
            return "—"
        }

        const s = String(value).trim()
        const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/)

        if (!m) {
            return s
        }

        return `${m[3]}/${m[2]}/${m[1]}`
    }

    getRemainingTime(item: RequestItemDto): string {
        const createdAt = item.createdAt

        if (!createdAt) {
            return "—"
        }

        const expire = new Date(createdAt).getTime() + 24 * 60 * 60 * 1000
        const diff = expire - Date.now()

        if (diff <= 0) {
            return "Đã hết hạn"
        }

        const totalMinutes = Math.floor(diff / 60000)
        const days = Math.floor(totalMinutes / 1440)
        const hours = Math.floor((totalMinutes % 1440) / 60)
        const minutes = totalMinutes % 60

        if (days > 0) {
            return `${days} ngày`
        }

        if (hours > 0) {
            return `${hours} giờ ${minutes} phút`
        }

        return `${minutes} phút`
    }

    onRowMouseEnter(requestId: number) {
        this.hoveredRowId = requestId
    }

    onRowMouseLeave(requestId: number) {
        if (this.hoveredRowId === requestId) {
            this.hoveredRowId = null
        }
    }

    onDetailButtonMouseEnter(requestId: number) {
        this.hoveredButtonId = requestId
    }

    onDetailButtonMouseLeave(requestId: number) {
        if (this.hoveredButtonId === requestId) {
            this.hoveredButtonId = null
        }
    }

    isRowHoverActive(requestId: number) {
        return !this.showDetails
            && !this.isExpanded(requestId)
            && this.hoveredRowId === requestId
            && this.hoveredButtonId !== requestId
    }

    private triggerRequestsSearch() {
        this.requestsSearch$.next()
    }

    private loadRequests() {
        this.requestsSearch$
            .pipe(
                debounceTime(10),
                tap(() => {
                    if (!Number.isFinite(this.listingId) || this.listingId <= 0) {
                        this.err = "ID nhà không hợp lệ"
                        this.items = []
                        this.total = 0
                        this.loading = false
                        this.reloading = false
                        this.cdr.markForCheck()
                        return
                    }

                    this.err = ""
                    this.loading = true
                    this.cdr.markForCheck()
                }),
                switchMap(() => {
                    if (!Number.isFinite(this.listingId) || this.listingId <= 0) {
                        return of<GetRequestsRes>({
                            listingId: this.listingId,
                            page: 1,
                            limit: this.limit,
                            total: 0,
                            filters: {},
                            permissions: {
                                canViewBookingRequests: false,
                                canViewHoldRequests: false,
                            },
                            items: [],
                        })
                    }

                    return this.requestsService
                        .getRequests(this.listingId, {
                            page: this.page,
                            limit: this.limit,
                            keyword: this.keyword,
                            status: this.statusFilter,
                            requestType: this.typeFilter,
                        })
                        .pipe(
                            catchError((error) => {
                                this.err =
                                    error?.error?.message ||
                                    "Không thể tải danh sách yêu cầu"

                                return of<GetRequestsRes>({
                                    listingId: this.listingId,
                                    page: this.page,
                                    limit: this.limit,
                                    total: 0,
                                    filters: {},
                                    permissions: {
                                        canViewBookingRequests: false,
                                        canViewHoldRequests: false,
                                    },
                                    items: [],
                                })
                            }),
                            finalize(() => { })
                        )
                }),
                takeUntil(this.destroy$)
            )
            .subscribe((res: GetRequestsRes) => {
                this.items = (res.items || []).map((item) => ({
                    ...item,
                    remainingTimeLabel: this.getRemainingTime(item),
                }))
                this.total = Number(res.total || 0)
                this.page = Number(res.page || 1)
                this.limit = Number(res.limit || 20)
                this.canViewBookingRequests = !!res.permissions?.canViewBookingRequests
                this.canViewHoldRequests = !!res.permissions?.canViewHoldRequests

                const currentType = this.typeFilter
                if (currentType === "BOOKING" && !res.permissions?.canViewBookingRequests) {
                    this.typeFilter = ""
                }

                if (currentType === "DEPOSIT_HOLD" && !res.permissions?.canViewHoldRequests) {
                    this.typeFilter = ""
                }

                this.loading = false
                this.reloading = false
                this.cdr.markForCheck()
            })
    }

}
