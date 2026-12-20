import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, Input, computed, inject, signal } from "@angular/core";
import { finalize } from "rxjs";
import {
  CalendarItem,
  ListingCalendarRes,
  ListingsService,
  ListingRes,
} from "../../../../services/listings.service";

type DayCell = {
  date: Date;
  key: string;
  inMonth: boolean;
  inRange: boolean;
  item?: CalendarItem;
};

type PriceRuleInfo = {
  label: string;
  name?: string | null;
  code?: number | null;
};

const VN_TZ = "Asia/Ho_Chi_Minh";

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function vnYmdFromDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: VN_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

function parseYmdUtc(ymd: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return new Date(Date.UTC(1970, 0, 1));
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const da = Number(m[3]);
  return new Date(Date.UTC(y, mo - 1, da));
}

function toYmd(d: Date) {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function startOfDay(d: Date) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function addDays(d: Date, days: number) {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + days);
  return x;
}

function startOfMonth(d: Date) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

function endOfMonth(d: Date) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
}

function mondayIndex(jsDay: number) {
  return (jsDay + 6) % 7;
}

function vnTodayUtcDate(): Date {
  return parseYmdUtc(vnYmdFromDate(new Date()));
}

function normalizeToVnDayUtc(d: Date): Date {
  return parseYmdUtc(vnYmdFromDate(d));
}

@Component({
  standalone: true,
  selector: "app-listing-calendar",
  imports: [CommonModule],
  templateUrl: "./calendar.component.html",
})
export class ListingCalendarComponent {
  private listingsService = inject(ListingsService);
  private cdr = inject(ChangeDetectorRef);

  @Input({ required: true }) listingId!: number;
  @Input() maxDate: Date | null = null;

  weekdayHeaders = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

  private today = vnTodayUtcDate();
  private defaultMax = startOfDay(addDays(this.today, 365));

  private createdDate = signal<Date | null>(null);

  calendarLoading = false;
  refreshing = signal(false);

  min = computed(() => {
    return startOfDay(this.createdDate() ?? this.today);
  });

  max = computed(() => {
    const d = this.maxDate ? normalizeToVnDayUtc(this.maxDate) : this.defaultMax;
    return startOfDay(d);
  });

  month = signal<Date>(startOfMonth(this.today));

  selectedDay = signal<string | null>(null);
  private selectedItemSnapshot = signal<CalendarItem | null>(null);

  selectedItem = computed<CalendarItem | null>(() => {
    const day = this.selectedDay();
    if (!day) return null;

    const currentMonthItem = this.itemsMap()[day];
    if (currentMonthItem) return currentMonthItem;

    const snapshot = this.selectedItemSnapshot();
    if (snapshot?.date === day) return snapshot;

    return null;
  });

  private selectTodayIfInRange() {
    const t = this.today

    if (t < this.min() || t > this.max()) return

    const key = toYmd(t)
    this.setSelectedDayState(key, this.itemsMap()[key] ?? null)
  }

  private setSelectedDayState(day: string | null, item?: CalendarItem | null) {
    this.selectedDay.set(day);

    if (!day) {
      this.selectedItemSnapshot.set(null);
      return;
    }

    if (item) {
      this.selectedItemSnapshot.set(item);
      return;
    }

    const fromCurrentMap = this.itemsMap()[day] ?? null;
    this.selectedItemSnapshot.set(fromCurrentMap);
  }

  loading = signal(false);
  err = signal("");

  itemsMap = signal<Record<string, CalendarItem>>({});

  monthLabel = computed(() => {
    const m = this.month();
    return `Tháng ${m.getUTCMonth() + 1} ${m.getUTCFullYear()}`;
  });

  monthInputValue = computed(() => {
    const m = this.month();
    return `${m.getUTCFullYear()}-${pad2(m.getUTCMonth() + 1)}`;
  });

  minMonth = computed(() => `${this.min().getUTCFullYear()}-${pad2(this.min().getUTCMonth() + 1)}`);
  maxMonth = computed(() => `${this.max().getUTCFullYear()}-${pad2(this.max().getUTCMonth() + 1)}`);

  cells = computed<DayCell[]>(() => {
    const m = startOfMonth(this.month());
    const first = startOfMonth(m);
    const last = endOfMonth(m);

    const gridStart = addDays(first, -mondayIndex(first.getUTCDay()));
    const gridEnd = addDays(last, 6 - mondayIndex(last.getUTCDay()));

    const min = this.min();
    const max = this.max();
    const map = this.itemsMap();

    const out: DayCell[] = [];
    let cur = startOfDay(gridStart);
    while (cur <= gridEnd) {
      const key = toYmd(cur);
      out.push({
        date: new Date(cur),
        key,
        inMonth: cur.getUTCMonth() === m.getUTCMonth(),
        inRange: cur >= min && cur <= max,
        item: map[key],
      });
      cur = addDays(cur, 1);
    }
    return out;
  });

  isToday(c: DayCell): boolean {
    return c.key === toYmd(this.today);
  }

  ngOnInit() {
    this.loadListingMinBound();
  }

  ngOnChanges() {
    if (this.listingId) this.loadListingMinBound();
  }

  private changeMonth(target: Date) {
    this.clampMonthAndLoad(target);

    if (this.pickerOpen()) {
      this.pickerYear.set(this.month().getUTCFullYear());
    }
  }

  prevMonth() {
    if (!this.canPrevMonth()) return;
    const m = this.month();
    this.changeMonth(new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() - 1, 1)));
  }

  nextMonth() {
    if (!this.canNextMonth()) return;
    const m = this.month();
    this.changeMonth(new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1)));
  }

  pickedYear = computed(() => this.month().getUTCFullYear());
  pickedMonth = computed(() => this.month().getUTCMonth() + 1);

  pickerOpen = signal(false);
  pickerYear = signal<number>(new Date().getFullYear());

  openPicker() {
    this.pickerYear.set(this.month().getUTCFullYear());
    this.pickerOpen.set(true);
  }

  closePicker() {
    this.pickerOpen.set(false);
  }

  togglePicker() {
    if (this.pickerOpen()) this.closePicker();
    else this.openPicker();
  }

  minYear = computed(() => this.min().getUTCFullYear());
  maxYear = computed(() => this.max().getUTCFullYear());

  setPickerYear(v: string) {
    const y = Number(v);
    if (!y) return;
    this.pickerYear.set(y);
  }

  decPickerYear() {
    const y = this.pickerYear();
    if (y <= this.minYear()) return;
    this.pickerYear.set(y - 1);
  }

  incPickerYear() {
    const y = this.pickerYear();
    if (y >= this.maxYear()) return;
    this.pickerYear.set(y + 1);
  }

  pickMonthYear(year: number, month1to12: number) {
    if (this.isMonthDisabled(year, month1to12)) return;
    this.clampMonthAndLoad(new Date(Date.UTC(year, month1to12 - 1, 1)));
    this.closePicker();
  }

  monthBtnClass(month1to12: number): string {
    const y = this.pickerYear();
    const isDisabled = this.isMonthDisabled(y, month1to12);
    if (isDisabled) return "bg-gray-50 text-gray-400 border-gray-200";

    const isCurrentViewed =
      y === this.pickedYear() && month1to12 === this.pickedMonth();

    if (isCurrentViewed) return "bg-blue-500 text-white border-blue-500 hover:bg-blue-600";

    return "bg-white text-gray-800 border-gray-200 hover:bg-gray-200";
  }

  monthOptions = [
    { value: 1, label: "Tháng 1" },
    { value: 2, label: "Tháng 2" },
    { value: 3, label: "Tháng 3" },
    { value: 4, label: "Tháng 4" },
    { value: 5, label: "Tháng 5" },
    { value: 6, label: "Tháng 6" },
    { value: 7, label: "Tháng 7" },
    { value: 8, label: "Tháng 8" },
    { value: 9, label: "Tháng 9" },
    { value: 10, label: "Tháng 10" },
    { value: 11, label: "Tháng 11" },
    { value: 12, label: "Tháng 12" },
  ];

  yearOptions = computed(() => {
    const minY = this.min().getUTCFullYear();
    const maxY = this.max().getUTCFullYear();
    const years: number[] = [];
    for (let y = minY; y <= maxY; y++) years.push(y);
    return years;
  });

  isMonthDisabled(year: number, month1to12: number) {
    const c = startOfMonth(new Date(Date.UTC(year, month1to12 - 1, 1)));
    if (endOfMonth(c) < this.min()) return true;
    if (c > startOfMonth(this.max())) return true;
    return false;
  }

  onPickMonth(mStr: string) {
    const m = Number(mStr);
    if (!m) return;
    const y = this.pickedYear();
    this.clampMonthAndLoad(new Date(Date.UTC(y, m - 1, 1)));
  }

  onPickYear(yStr: string) {
    const y = Number(yStr);
    if (!y) return;

    let m = this.pickedMonth();
    if (this.isMonthDisabled(y, m)) {
      let found: number | null = null;
      for (let step = 0; step < 12; step++) {
        const down = m - step;
        const up = m + step;
        if (down >= 1 && !this.isMonthDisabled(y, down)) {
          found = down;
          break;
        }
        if (up <= 12 && !this.isMonthDisabled(y, up)) {
          found = up;
          break;
        }
      }
      if (found) m = found;
    }

    this.clampMonthAndLoad(new Date(Date.UTC(y, m - 1, 1)));
  }

  canPrevMonth = computed(() => {
    const m = this.month();
    const prev = startOfMonth(new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() - 1, 1)));
    return endOfMonth(prev) >= this.min();
  });

  canNextMonth = computed(() => {
    const m = this.month();
    const next = startOfMonth(new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1)));
    return next <= startOfMonth(this.max());
  });

  onCellClick(c: DayCell) {
    if (!c.inMonth || !c.inRange) return;

    const m = startOfMonth(c.date);
    if (toYmd(m) !== toYmd(startOfMonth(this.month()))) {
      this.clampMonthAndLoad(m);
    }

    this.setSelectedDayState(c.key, c.item ?? null);
    this.cdr.markForCheck();
  }

  formatYmdToVn(ymd: string | null): string {
    if (!ymd) return "";

    const [y, m, d] = ymd.split("-");
    if (!y || !m || !d) return ymd;

    return `${d}/${m}/${y}`;
  }

  cellBgClass(c: DayCell): string {
    if (!c.inMonth) return "bg-gray-50 text-gray-300 border-gray-200";
    if (!c.inRange) return "bg-gray-100 text-gray-400 border-gray-200";

    const st = c.item?.status ?? "UNAVAILABLE";
    switch (st) {
      case "AVAILABLE":
        return "bg-green-50 border-green-200";
      case "HOLD":
        return "bg-yellow-50 border-yellow-200";
      case "BOOKED":
        return "bg-red-50 border-red-200";
      case "BLOCKED":
      case "UNAVAILABLE":
        return "bg-gray-200 border-gray-200 text-gray-700";
      case "MAINTENANCE":
        return "bg-purple-50 border-purple-200";
      default:
        return "bg-white border-gray-200";
    }
  }

  statusLabel(status?: string): string {
    switch (status) {
      case "AVAILABLE":
        return "Còn trống";
      case "HOLD":
        return "Đang giữ chỗ";
      case "BOOKED":
        return "Đã đặt";
      case "BLOCKED":
        return "Bị chặn";
      case "MAINTENANCE":
        return "Bảo trì";
      case "UNAVAILABLE":
        return "Không khả dụng";
      default:
        return status || "—";
    }
  }

  statusBadgeClass(status?: string): string {
    switch (status) {
      case "AVAILABLE":
        return "bg-green-50 text-green-700 border-green-200";
      case "HOLD":
        return "bg-yellow-100 text-yellow-700 border-yellow-200";
      case "BOOKED":
        return "bg-red-100 text-red-700 border-red-200";
      case "BLOCKED":
      case "UNAVAILABLE":
        return "bg-gray-200 text-gray-700 border-gray-300";
      case "MAINTENANCE":
        return "bg-purple-100 text-purple-700 border-purple-200";
      default:
        return "bg-gray-100 text-gray-600 border-gray-200";
    }
  }

  priceRuleDisplay(item: CalendarItem | null): PriceRuleInfo {
    if (!item) return { label: "—" };

    switch (item.priceSource) {
      case "SEASON":
        return {
          label: "",
          name: item.priceSourceName || "—",
          code: item.priceSourceCode ?? null,
        };

      case "DEFAULT":
        return { label: "Giá mặc định" };

      case "OVERRIDE":
        return { label: "Giá tùy chỉnh" };

      default:
        return { label: "—" };
    }
  }

  selectedClass(c: DayCell): string {
    const sel = this.selectedDay();
    if (!sel) return "";
    return c.key === sel ? "ring-2 ring-blue-400 bg-blue-100" : "";
  }

  priceText(c: DayCell): string {
    if (!c.inMonth || !c.inRange) return "";
    const p = c.item?.price;
    if (p == null) return "";
    return `${p.toLocaleString("vi-VN")}đ`;
  }

  private loadListingMinBound() {
    this.createdDate.set(null);
    this.itemsMap.set({});
    this.err.set("");

    if (!this.listingId) return;

    this.listingsService.getListingInfo(this.listingId).subscribe({
      next: (res: ListingRes) => {
        const createdYmdVn = vnYmdFromDate(new Date(res.createdAt));
        const created = startOfDay(parseYmdUtc(createdYmdVn));

        this.createdDate.set(created <= this.today ? created : this.today);
        this.clampMonthAndLoad(startOfMonth(this.today));
        this.cdr.markForCheck();
      },
      error: () => {
        this.createdDate.set(this.today);
        this.clampMonthAndLoad(startOfMonth(this.today));
        this.cdr.markForCheck();
      },
    });
  }

  private clampMonthAndLoad(targetMonth: Date) {
    const min = this.min();
    const max = this.max();

    let m = startOfMonth(targetMonth);

    if (endOfMonth(m) < min) m = startOfMonth(min);
    if (m > startOfMonth(max)) m = startOfMonth(max);

    this.month.set(m);
    this.loadMonth();
  }

  private loadMonth(opts?: { keepOld?: boolean }) {
    this.err.set("");
    this.loading.set(true);

    const min = this.min();
    const max = this.max();

    const rawFrom = startOfMonth(this.month());
    const rawTo = endOfMonth(this.month());

    const from = rawFrom < min ? min : rawFrom;
    const to = rawTo > max ? max : rawTo;

    if (!this.listingId || from > to) {
      this.itemsMap.set({});
      this.loading.set(false);
      this.refreshing.set(false);
      return;
    }

    this.listingsService
      .getListingCalendar(this.listingId, toYmd(from), toYmd(to))
      .pipe(
        finalize(() => {
          this.loading.set(false);
          this.refreshing.set(false);
          this.cdr.markForCheck();
        })
      )
      .subscribe({
        next: (res: ListingCalendarRes) => {
          const map: Record<string, CalendarItem> = {}
          for (const it of res.items) map[it.date] = it
          this.itemsMap.set(map)

          const selected = this.selectedDay()
          if (selected && map[selected]) {
            this.selectedItemSnapshot.set(map[selected])
          } else if (!selected) {
            this.selectTodayIfInRange()
          }

          this.cdr.markForCheck()
        },
        error: (e) => {
          if (!opts?.keepOld) this.itemsMap.set({});
          this.err.set(e?.error?.message || "Không tải được dữ liệu lịch");
          this.cdr.markForCheck();
        },
      });
  }

  refreshCalendar() {
    if (this.loading()) return;

    this.refreshing.set(true);
    this.cdr.markForCheck();

    setTimeout(() => {
      this.loadMonth({ keepOld: true });
    }, 300);
  }

  goToday() {
    const t = this.today;

    this.clampMonthAndLoad(t);

    if (t >= this.min() && t <= this.max()) {
      const key = toYmd(t);
      this.setSelectedDayState(key, this.itemsMap()[key] ?? null);
    }
  }
}