import { Component, inject, ChangeDetectorRef, HostListener } from "@angular/core";
import { CommonModule } from "@angular/common";
import { Router, RouterLink } from "@angular/router";
import { FormControl, FormsModule, ReactiveFormsModule } from "@angular/forms";
import { debounceTime, distinctUntilChanged, finalize, startWith } from "rxjs/operators";
import { AdminListingsService, ListingRow } from "../../../services/admin-listings.service";
import { catchError, forkJoin, map, of } from "rxjs";
import { MediaService } from "../../../services/media.service";

type ImgState = { url: string; expAt: number }; // expAt (ms)

@Component({
    standalone: true,
    selector: "app-admin-listings",
    imports: [CommonModule, RouterLink, ReactiveFormsModule, FormsModule],
    templateUrl: "./admin-listings.component.html",
})
export class AdminListingsComponent {
    private adminListingsService = inject(AdminListingsService);
    private mediaService = inject(MediaService);
    private cdr = inject(ChangeDetectorRef);
    private router = inject(Router);

    loading = false;
    err = "";

    qCtrl = new FormControl<string>("", { nonNullable: true });

    rawItems: ListingRow[] = [];

    filteredItems: ListingRow[] = [];
    pagedItems: ListingRow[] = [];

    page = 1;
    pageSize = 20;

    private imgCache = new Map<string, ImgState>();
    private presignInFlight = new Set<string>();

    get totalPages() {
        return Math.max(1, Math.ceil((this.filteredItems.length || 0) / (this.pageSize || 1)));
    }

    ngOnInit() {
        // auto filter like activity
        this.qCtrl.valueChanges
            .pipe(startWith(this.qCtrl.value), debounceTime(200), distinctUntilChanged())
            .subscribe(() => {
                this.page = 1;
                this.applyFilterAndPage();
                this.cdr.markForCheck();
            });

        this.load();
    }

    // ===== image =====
    imgSrc(objectKey?: string | null): string | null {
        const key = String(objectKey ?? "").trim();
        if (!key) return null;

        const hit = this.imgCache.get(key);
        if (!hit) return null;

        if (Date.now() > hit.expAt - 10_000) return null;

        return hit.url;
    }

    private presignIfNeeded(key: string) {
        const hit = this.imgCache.get(key);
        if (hit && Date.now() < hit.expAt - 10_000) return of(null);

        if (this.presignInFlight.has(key)) return of(null);
        this.presignInFlight.add(key);

        return this.mediaService.presign(key).pipe(
            map((r) => {
                this.imgCache.set(key, {
                    url: r.url,
                    expAt: Date.now() + (Number(r.expiresSeconds) || 300) * 1000,
                });
                return null;
            }),
            catchError(() => of(null)),
            finalize(() => {
                this.presignInFlight.delete(key);
            })
        );
    }

    // ===== load =====
    load() {
        this.loading = true;
        this.err = "";
        this.cdr.markForCheck();

        this.adminListingsService.listListings()
            .pipe(
                catchError((e) => {
                    this.err = e?.error?.message || "Không tải được danh sách nhà";
                    this.rawItems = [];
                    this.filteredItems = [];
                    this.pagedItems = [];
                    this.page = 1;
                    this.cdr.markForCheck();
                    return of({ items: [] });
                }),
                finalize(() => {
                    this.loading = false;
                    this.cdr.markForCheck();
                })
            )
            .subscribe((res: any) => {
                this.rawItems = res.items ?? [];
                this.applyFilterAndPage();
                this.cdr.markForCheck();
            });
    }

    refreshListings() {
        this.pagedItems = [];
        this.cdr.markForCheck();

        setTimeout(() => {
            this.load();
        }, 120);
    }

    clearSearch() {
        this.qCtrl.setValue("");
    }

    // ===== search all fields =====
    private normalize(s: unknown): string {
        return String(s ?? "")
            .toLowerCase()
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .trim();
    }

    private rowHaystack(x: any): string {
        const parts: any[] = [];

        parts.push(x?.id);
        parts.push(x?.name);
        parts.push(x?.address);
        parts.push(x?.status);

        parts.push(x?.paymentType);
        parts.push(x?.hostUserCode);
        parts.push(x?.hostFullName);
        parts.push(x?.hostEmail);
        parts.push(x?.hostPhone);

        parts.push(x?.createdAt);
        parts.push(x?.updatedAt);

        return this.normalize(parts.filter((v) => v !== null && v !== undefined && String(v).trim() !== "").join(" "));
    }

    private applyFilterAndPage() {
        const q = this.normalize(this.qCtrl.value);

        this.filteredItems = !q
            ? this.rawItems
            : this.rawItems.filter((x: any) => this.rowHaystack(x).includes(q));

        // clamp page
        const maxPage = Math.max(1, Math.ceil(this.filteredItems.length / (this.pageSize || 1)));
        if (this.page > maxPage) this.page = maxPage;
        if (this.page < 1) this.page = 1;

        const start = (this.page - 1) * this.pageSize;
        const end = start + this.pageSize;
        this.pagedItems = this.filteredItems.slice(start, end);

        this.presignVisibleImages();
    }

    private presignVisibleImages() {
        const keys = Array.from(
            new Set(
                this.pagedItems
                    .map((x: any) => String(x?.primaryImageObjectKey ?? "").trim())
                    .filter(Boolean)
            )
        );

        if (keys.length === 0) return;

        forkJoin(keys.map((k) => this.presignIfNeeded(k))).subscribe(() => {
            this.cdr.markForCheck();
        });
    }

    // ===== pagination =====
    prev() {
        if (this.page <= 1) return;
        this.page--;
        this.applyFilterAndPage();
        this.cdr.markForCheck();
    }

    next() {
        if (this.page >= this.totalPages) return;
        this.page++;
        this.applyFilterAndPage();
        this.cdr.markForCheck();
    }

    setPageSize(v: number) {
        const n = Number(v);
        if (!Number.isFinite(n) || n <= 0) return;

        this.pageSize = n;
        this.page = 1;
        this.applyFilterAndPage();
        this.cdr.markForCheck();
    }

    trackById = (_: number, x: ListingRow) => x.id;

    openListing(x: ListingRow) {
        this.router.navigate(["/admin/listings", x.id]);
    }

    // ===== image preview =====
    showPreview = false;
    previewUrl: string | null = null;

    openPreview(url?: string | null) {
        if (!url) return;
        this.previewUrl = url;
        this.showPreview = true;
    }

    closePreview() {
        this.showPreview = false;
        this.previewUrl = null;
    }

    @HostListener("document:keydown", ["$event"])
    onKeyDown(ev: KeyboardEvent) {
        if (!this.showPreview) return;

        if (ev.key === "Escape") {
            ev.preventDefault();
            this.closePreview();
        }
    }
}