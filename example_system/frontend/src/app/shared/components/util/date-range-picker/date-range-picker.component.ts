import {
    ChangeDetectorRef,
    Component,
    ElementRef,
    EventEmitter,
    HostListener,
    Input,
    OnChanges,
    OnInit,
    Output,
    SimpleChanges,
    inject,
} from "@angular/core"
import { CommonModule } from "@angular/common"
import { Observable, forkJoin, of } from "rxjs"
import { catchError, finalize } from "rxjs/operators"
import { ListingAvailabilityRes, ListingsService } from "../../../../services/listings.service"

type CalendarMonth = {
    year: number
    month: number
}

type CalendarCell = {
    ymd: string
    day: number
    inCurrentMonth: boolean
    disabled: boolean
    available: boolean | null
    isToday: boolean
    isStart: boolean
    isEnd: boolean
    isInRange: boolean
    canHoverRange: boolean
}

const VN_TZ = "Asia/Ho_Chi_Minh"

@Component({
    selector: "app-date-range-picker",
    standalone: true,
    imports: [CommonModule],
    templateUrl: "./date-range-picker.component.html",
})
export class DateRangePickerComponent implements OnInit, OnChanges {
    private cdr = inject(ChangeDetectorRef)
    private el = inject<ElementRef<HTMLElement>>(ElementRef)
    private listingsService = inject(ListingsService)

    @Input({ required: true }) listingId!: number

    @Input() from: string | null = null
    @Input() to: string | null = null
    @Input() disabled = false
    @Input() placeholderFrom = "DD/MM/YYYY"
    @Input() placeholderTo = "DD/MM/YYYY"

    @Output() rangeChange = new EventEmitter<{ from: string; to: string }>()

    open = false
    loadingAvailability = false

    draftFrom: string | null = null
    draftTo: string | null = null
    hoverYmd: string | null = null

    hoverRangeValid = false
    private hoverRangeSet = new Set<string>()

    leftMonth: CalendarMonth = this.getMonthFromDate(this.getComputedMinDateAsDate())
    leftMonthGrid: CalendarCell[] = []
    rightMonthGrid: CalendarCell[] = []

    weekdayHeaders = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"]

    monthLabels = [
        "Tháng 1",
        "Tháng 2",
        "Tháng 3",
        "Tháng 4",
        "Tháng 5",
        "Tháng 6",
        "Tháng 7",
        "Tháng 8",
        "Tháng 9",
        "Tháng 10",
        "Tháng 11",
        "Tháng 12",
    ]

    private skipMonthSyncOnce = false
    private availabilityMap: Record<string, boolean> = {}

    ngOnInit(): void {
        this.syncDraftFromInputs()

        if (this.draftFrom) {
            const d = this.parseYmd(this.draftFrom)
            if (d) {
                this.leftMonth = this.clampMonth(this.getMonthFromDate(d))
            }
        } else {
            this.leftMonth = this.clampMonth(this.getMonthFromDate(this.getComputedMinDateAsDate()))
        }

        this.rebuildVisibleGrids()

        if (this.listingId) {
            this.loadVisibleMonthsAvailability()
        }
    }

    ngOnChanges(changes: SimpleChanges): void {
        if (changes["from"] || changes["to"]) {
            this.syncDraftFromInputs()
            this.clearHoverState()

            if (this.skipMonthSyncOnce && this.open) {
                this.skipMonthSyncOnce = false
                this.rebuildVisibleGrids()
                this.cdr.markForCheck()
                return
            }

            if (this.draftFrom) {
                const d = this.parseYmd(this.draftFrom)
                if (d) {
                    this.leftMonth = this.clampMonth(this.getMonthFromDate(d))
                }
            } else {
                this.leftMonth = this.clampMonth(this.getMonthFromDate(this.getComputedMinDateAsDate()))
            }

            this.rebuildVisibleGrids()

            if (this.listingId) {
                this.loadVisibleMonthsAvailability()
            }

            this.cdr.markForCheck()
        }

        if (changes["listingId"] && !changes["listingId"].firstChange) {
            this.availabilityMap = {}
            this.syncDraftFromInputs()
            this.clearHoverState()
            this.leftMonth = this.clampMonth(this.getMonthFromDate(this.getComputedMinDateAsDate()))
            this.rebuildVisibleGrids()
            this.loadVisibleMonthsAvailability()
            this.cdr.markForCheck()
        }
    }

    get displayFrom(): string {
        return this.draftFrom ? this.toDisplay(this.draftFrom) : ""
    }

    get displayTo(): string {
        return this.draftTo ? this.toDisplay(this.draftTo) : ""
    }

    get rightMonth(): CalendarMonth {
        return this.addMonths(this.leftMonth, 1)
    }

    openPicker() {
        if (this.disabled) return
        this.open = true
        this.loadVisibleMonthsAvailability()
        this.cdr.markForCheck()
    }

    closePicker() {
        this.open = false
        this.clearHoverState()
        this.rebuildVisibleGrids()
        this.cdr.markForCheck()
    }

    prevMonth() {
        if (!this.canPrevMonth()) return
        this.leftMonth = this.addMonths(this.leftMonth, -1)
        this.clearHoverState()
        this.rebuildVisibleGrids()
        this.loadVisibleMonthsAvailability()
        this.cdr.markForCheck()
    }

    nextMonth() {
        if (!this.canNextMonth()) return
        this.leftMonth = this.addMonths(this.leftMonth, 1)
        this.clearHoverState()
        this.rebuildVisibleGrids()
        this.loadVisibleMonthsAvailability()
        this.cdr.markForCheck()
    }

    canPrevMonth(): boolean {
        const prev = this.addMonths(this.leftMonth, -1)
        const prevStart = new Date(prev.year, prev.month - 1, 1)
        const min = this.getComputedMinDateAsDate()
        const minMonth = new Date(min.getFullYear(), min.getMonth(), 1)
        return prevStart >= minMonth
    }

    canNextMonth(): boolean {
        const next = this.addMonths(this.leftMonth, 1)
        const nextStart = new Date(next.year, next.month - 1, 1)
        const max = this.getComputedMaxDateAsDate()
        const maxMonth = new Date(max.getFullYear(), max.getMonth(), 1)
        return nextStart <= maxMonth
    }

    onHoverCell(cell: CalendarCell) {
        if (!cell.inCurrentMonth) {
            if (this.hoverYmd || this.hoverRangeValid || this.hoverRangeSet.size) {
                this.clearHoverState()
                this.rebuildVisibleGrids()
                this.cdr.markForCheck()
            }
            return
        }

        if (this.draftFrom && !this.draftTo && cell.ymd > this.draftFrom) {
            if (!this.canSelectAsEndDate(cell.ymd)) {
                if (this.hoverYmd || this.hoverRangeValid || this.hoverRangeSet.size) {
                    this.clearHoverState()
                    this.rebuildVisibleGrids()
                    this.cdr.markForCheck()
                }
                return
            }

            if (this.hoverYmd === cell.ymd) return

            this.hoverYmd = cell.ymd
            this.buildHoverRange()
            this.rebuildVisibleGrids()
            this.cdr.markForCheck()
            return
        }

        if (this.hoverYmd || this.hoverRangeValid || this.hoverRangeSet.size) {
            this.clearHoverState()
            this.rebuildVisibleGrids()
            this.cdr.markForCheck()
        }
    }

    onSelectCell(cell: CalendarCell) {
        if (!cell.inCurrentMonth || cell.disabled) return

        const ymd = cell.ymd

        if (!this.draftFrom || (this.draftFrom && this.draftTo)) {
            if (!this.canSelectAsStartDate(ymd)) return

            this.draftFrom = ymd
            this.draftTo = null
            this.clearHoverState()
            this.rebuildVisibleGrids()
            this.emitValue()
            this.cdr.markForCheck()
            return
        }

        if (ymd === this.draftFrom) {
            this.draftFrom = null
            this.draftTo = null
            this.clearHoverState()
            this.rebuildVisibleGrids()
            this.emitValue()
            this.cdr.markForCheck()
            return
        }

        if (ymd < this.draftFrom) {
            if (!this.canSelectAsStartDate(ymd)) return

            this.draftFrom = ymd
            this.draftTo = null
            this.clearHoverState()
            this.rebuildVisibleGrids()
            this.emitValue()
            this.cdr.markForCheck()
            return
        }

        if (!this.canSelectAsEndDate(ymd)) {
            if (this.canSelectAsStartDate(ymd)) {
                this.draftFrom = ymd
                this.draftTo = null
                this.clearHoverState()
                this.rebuildVisibleGrids()
                this.emitValue()
                this.cdr.markForCheck()
            }
            return
        }

        this.draftTo = ymd
        this.clearHoverState()
        this.rebuildVisibleGrids()
        this.emitValue()
        this.closePicker()
    }

    monthTitle(month: CalendarMonth): string {
        return `${this.monthLabels[month.month - 1]} ${month.year}`
    }

    private rebuildVisibleGrids() {
        this.leftMonthGrid = this.buildMonthGrid(this.leftMonth)
        this.rightMonthGrid = this.buildMonthGrid(this.rightMonth)
    }

    private buildMonthGrid(month: CalendarMonth): CalendarCell[] {
        const first = new Date(month.year, month.month - 1, 1)
        const firstWeekday = this.getMondayFirstWeekday(first)
        const gridStart = new Date(month.year, month.month - 1, 1 - firstWeekday)

        const cells: CalendarCell[] = []

        for (let i = 0; i < 42; i++) {
            const d = new Date(gridStart)
            d.setDate(gridStart.getDate() + i)

            const ymd = this.formatYmd(d)
            const inCurrentMonth = d.getMonth() === month.month - 1
            const available = this.getAvailabilityForDay(ymd)
            const isStart = !!this.draftFrom && ymd === this.draftFrom
            const isEnd = !!this.draftTo && ymd === this.draftTo
            const disabled = (!inCurrentMonth || !this.canSelectCell(ymd, inCurrentMonth)) && !isStart && !isEnd

            let isInRange = false
            if (this.draftFrom && this.draftTo) {
                isInRange = ymd > this.draftFrom && ymd < this.draftTo
            } else if (this.draftFrom && !this.draftTo && this.hoverRangeValid) {
                isInRange =
                    this.hoverRangeSet.has(ymd) &&
                    ymd !== this.draftFrom &&
                    ymd !== this.hoverYmd
            }

            const canHoverRange =
                inCurrentMonth &&
                !disabled &&
                !isStart &&
                !isEnd &&
                !isInRange &&
                !this.isToday(ymd) &&
                !!this.draftFrom &&
                !this.draftTo &&
                ymd > this.draftFrom

            cells.push({
                ymd,
                day: d.getDate(),
                inCurrentMonth,
                disabled,
                available,
                isToday: this.isToday(ymd),
                isStart,
                isEnd,
                isInRange,
                canHoverRange,
            })
        }

        return cells
    }

    private clearHoverState() {
        this.hoverYmd = null
        this.hoverRangeValid = false
        this.hoverRangeSet.clear()
    }

    private buildHoverRange() {
        this.hoverRangeSet.clear()
        this.hoverRangeValid = false

        if (!this.draftFrom || !this.hoverYmd || this.hoverYmd <= this.draftFrom) {
            return
        }

        const fromDate = this.parseYmd(this.draftFrom)
        const toDate = this.parseYmd(this.hoverYmd)

        if (!fromDate || !toDate || fromDate >= toDate) {
            return
        }

        let valid = true
        let cur = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate())
        const end = new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate())

        while (cur < end) {
            const ymd = this.formatYmd(cur)

            if (!this.isSelectableDate(ymd)) {
                valid = false
                break
            }

            cur.setDate(cur.getDate() + 1)
        }

        if (!valid) {
            this.hoverRangeValid = false
            this.hoverRangeSet.clear()
            return
        }

        cur = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate())
        while (cur < end) {
            this.hoverRangeSet.add(this.formatYmd(cur))
            cur.setDate(cur.getDate() + 1)
        }

        this.hoverRangeValid = true
    }

    private emitValue() {
        this.skipMonthSyncOnce = true
        this.rangeChange.emit({
            from: this.draftFrom || "",
            to: this.draftTo || "",
        })
    }

    private syncDraftFromInputs() {
        this.draftFrom = this.normalizeAndClampInputYmd(this.from)
        this.draftTo = this.normalizeAndClampInputYmd(this.to)

        if (this.draftFrom && this.draftTo && this.draftTo <= this.draftFrom) {
            this.draftTo = null
        }

        if (this.draftFrom && this.draftTo && !this.isRangeSelectable(this.draftFrom, this.draftTo)) {
            this.draftTo = null
        }
    }

    private vnNow(): Date {
        const now = new Date()

        const parts = new Intl.DateTimeFormat("en-CA", {
            timeZone: VN_TZ,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hourCycle: "h23",
        }).formatToParts(now)

        const y = Number(parts.find((p) => p.type === "year")?.value ?? "1970")
        const m = Number(parts.find((p) => p.type === "month")?.value ?? "1")
        const d = Number(parts.find((p) => p.type === "day")?.value ?? "1")
        const hh = Number(parts.find((p) => p.type === "hour")?.value ?? "0")
        const mm = Number(parts.find((p) => p.type === "minute")?.value ?? "0")
        const ss = Number(parts.find((p) => p.type === "second")?.value ?? "0")

        return new Date(y, m - 1, d, hh, mm, ss)
    }

    private vnToday(): Date {
        const now = this.vnNow()
        return new Date(now.getFullYear(), now.getMonth(), now.getDate())
    }

    private getComputedMinDateAsDate(): Date {
        const now = this.vnNow()
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())

        if (now.getHours() < 10) {
            return today
        }

        return this.addDaysDateOnly(today, 1)
    }

    private getComputedMaxDateAsDate(): Date {
        return this.addDaysDateOnly(this.vnToday(), 365)
    }

    private getComputedMinDate(): string {
        return this.formatYmd(this.getComputedMinDateAsDate())
    }

    private getComputedMaxDate(): string {
        return this.formatYmd(this.getComputedMaxDateAsDate())
    }

    private normalizeAndClampInputYmd(v: string | null | undefined): string | null {
        const ymd = this.normalizeYmd(v)
        if (!ymd) return null
        if (!this.isWithinSelectableBounds(ymd)) return null
        return ymd
    }

    private isWithinSelectableBounds(ymd: string): boolean {
        return ymd >= this.getComputedMinDate() && ymd <= this.getComputedMaxDate()
    }

    private isSelectableDate(ymd: string): boolean {
        if (!this.isWithinSelectableBounds(ymd)) return false

        const available = this.getAvailabilityForDay(ymd)
        return available === true
    }

    private canSelectAsStartDate(ymd: string): boolean {
        return this.isSelectableDate(ymd)
    }

    private canSelectAsEndDate(ymd: string): boolean {
        if (!this.draftFrom) return false
        if (!this.isWithinSelectableBounds(ymd)) return false
        if (ymd <= this.draftFrom) return false
        return this.isRangeSelectable(this.draftFrom, ymd)
    }

    private canSelectCell(ymd: string, inCurrentMonth: boolean): boolean {
        if (!inCurrentMonth) return false
        if (!this.isWithinSelectableBounds(ymd)) return false

        if (!this.draftFrom || (this.draftFrom && this.draftTo)) {
            return this.canSelectAsStartDate(ymd)
        }

        if (ymd === this.draftFrom) return true
        if (ymd < this.draftFrom) return this.canSelectAsStartDate(ymd)

        return this.canSelectAsEndDate(ymd)
    }

    private getAvailabilityForDay(ymd: string): boolean | null {
        if (Object.prototype.hasOwnProperty.call(this.availabilityMap, ymd)) {
            return this.availabilityMap[ymd]
        }
        return null
    }

    private isRangeSelectable(fromYmd: string, toYmd: string): boolean {
        const fromDate = this.parseYmd(fromYmd)
        const toDate = this.parseYmd(toYmd)

        if (!fromDate || !toDate || fromDate >= toDate) return false

        let cur = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate())
        const end = new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate())

        while (cur < end) {
            const ymd = this.formatYmd(cur)
            if (!this.isSelectableDate(ymd)) return false
            cur.setDate(cur.getDate() + 1)
        }

        return true
    }

    private loadVisibleMonthsAvailability() {
        if (!this.listingId) {
            this.availabilityMap = {}
            this.rebuildVisibleGrids()
            this.cdr.markForCheck()
            return
        }

        const ranges = [this.getMonthFetchRange(this.leftMonth), this.getMonthFetchRange(this.rightMonth)]
        const unique = new Map<string, { from: string; to: string }>()

        for (const r of ranges) {
            if (!r) continue
            unique.set(`${r.from}_${r.to}`, r)
        }

        const requests: Observable<ListingAvailabilityRes>[] = Array.from(unique.values()).map((r) =>
            this.listingsService.getListingAvailability(this.listingId, r.from, r.to).pipe(
                catchError(() =>
                    of<ListingAvailabilityRes>({
                        listingId: this.listingId,
                        from: r.from,
                        to: r.to,
                        items: [],
                    })
                )
            )
        )

        if (!requests.length) {
            this.availabilityMap = {}
            this.rebuildVisibleGrids()
            this.cdr.markForCheck()
            return
        }

        this.loadingAvailability = true
        this.cdr.markForCheck()

        forkJoin(requests)
            .pipe(
                finalize(() => {
                    this.loadingAvailability = false
                    this.rebuildVisibleGrids()
                    this.cdr.markForCheck()
                })
            )
            .subscribe((responses) => {
                const nextMap: Record<string, boolean> = {}

                for (const res of responses) {
                    const from = this.parseYmd(res.from)
                    const to = this.parseYmd(res.to)

                    if (!from || !to || from > to) continue

                    let cur = new Date(from.getFullYear(), from.getMonth(), from.getDate())
                    const end = new Date(to.getFullYear(), to.getMonth(), to.getDate())

                    while (cur <= end) {
                        nextMap[this.formatYmd(cur)] = false
                        cur.setDate(cur.getDate() + 1)
                    }

                    for (const item of res.items || []) {
                        const ymd = this.normalizeYmd(item.date)
                        if (ymd) {
                            nextMap[ymd] = !!item.available
                        }
                    }
                }

                this.availabilityMap = nextMap
                this.rebuildVisibleGrids()
                this.cdr.markForCheck()
            })
    }

    private getMonthFetchRange(month: CalendarMonth): { from: string; to: string } | null {
        const rawFrom = new Date(month.year, month.month - 1, 1)
        const rawTo = new Date(month.year, month.month, 0)

        const min = this.getComputedMinDateAsDate()
        const max = this.getComputedMaxDateAsDate()

        let from = rawFrom
        let to = rawTo

        if (from < min) from = new Date(min)
        if (to > max) to = new Date(max)

        if (from > to) return null

        return {
            from: this.formatYmd(from),
            to: this.formatYmd(to),
        }
    }

    private clampMonth(month: CalendarMonth): CalendarMonth {
        const monthStart = new Date(month.year, month.month - 1, 1)
        const min = this.getComputedMinDateAsDate()
        const max = this.getComputedMaxDateAsDate()

        const minMonth = new Date(min.getFullYear(), min.getMonth(), 1)
        const maxMonth = new Date(max.getFullYear(), max.getMonth(), 1)

        if (monthStart < minMonth) return this.getMonthFromDate(minMonth)
        if (monthStart > maxMonth) return this.getMonthFromDate(maxMonth)
        return month
    }

    private getMondayFirstWeekday(d: Date): number {
        const day = d.getDay()
        return day === 0 ? 6 : day - 1
    }

    private getMonthFromDate(d: Date): CalendarMonth {
        return {
            year: d.getFullYear(),
            month: d.getMonth() + 1,
        }
    }

    private addMonths(month: CalendarMonth, offset: number): CalendarMonth {
        const d = new Date(month.year, month.month - 1 + offset, 1)
        return {
            year: d.getFullYear(),
            month: d.getMonth() + 1,
        }
    }

    private parseYmd(v: string | null | undefined): Date | null {
        const s = String(v || "").trim()
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null

        const [y, m, d] = s.split("-").map(Number)
        const out = new Date(y, m - 1, d)

        if (
            out.getFullYear() !== y ||
            out.getMonth() !== m - 1 ||
            out.getDate() !== d
        ) return null

        return out
    }

    private formatYmd(d: Date): string {
        const y = d.getFullYear()
        const m = String(d.getMonth() + 1).padStart(2, "0")
        const day = String(d.getDate()).padStart(2, "0")
        return `${y}-${m}-${day}`
    }

    private toDisplay(ymd: string): string {
        const d = this.parseYmd(ymd)
        if (!d) return ""
        const dd = String(d.getDate()).padStart(2, "0")
        const mm = String(d.getMonth() + 1).padStart(2, "0")
        const yyyy = d.getFullYear()
        return `${dd}/${mm}/${yyyy}`
    }

    private normalizeYmd(v: string | null | undefined): string | null {
        const s = String(v || "").trim()
        return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null
    }

    private addDaysDateOnly(d: Date, days: number): Date {
        const x = new Date(d.getFullYear(), d.getMonth(), d.getDate())
        x.setDate(x.getDate() + days)
        return x
    }

    private isToday(ymd: string): boolean {
        return ymd === this.formatYmd(this.vnToday())
    }

    @HostListener("document:mousedown", ["$event"])
    onDocumentMouseDown(ev: MouseEvent) {
        if (!this.open) return

        const root = this.el.nativeElement
        const target = ev.target as Node | null

        if (target && !root.contains(target)) {
            this.closePicker()
        }
    }
}