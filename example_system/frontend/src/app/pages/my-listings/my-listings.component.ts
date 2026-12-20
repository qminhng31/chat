import { CommonModule, DatePipe } from "@angular/common"
import { Component, computed, inject, signal } from "@angular/core"
import { FormsModule } from "@angular/forms"
import { Router } from "@angular/router"
import { catchError, finalize, of } from "rxjs"
import { ListingsService, type GetListingsRes, type ListingDto, type ListingRole } from "../../services/listings.service"

type SummaryKey = "ALL" | "MANAGEMENT" | "AGENT"

type ListingViewItem = {
    id: number
    name: string
    address: string
    capacity: number | null
    createdAt?: string
    roles: ListingRole[]
}

@Component({
    selector: "app-my-listings",
    standalone: true,
    imports: [CommonModule, FormsModule, DatePipe],
    templateUrl: "./my-listings.component.html",
})
export class MyListingsComponent {
    private listingsService = inject(ListingsService)
    private router = inject(Router)

    loading = signal(false)
    err = signal("")

    keyword = signal("")
    activeSummary = signal<SummaryKey>("ALL")

    private rawListings = signal<ListingViewItem[]>([])

    totalCount = computed(() => this.rawListings().length)

    managementCount = computed(() =>
        this.rawListings().filter((item) => item.roles.includes("MANAGEMENT")).length
    )

    agentCount = computed(() =>
        this.rawListings().filter((item) => item.roles.includes("AGENT")).length
    )

    filteredListings = computed(() => {
        const q = this.keyword().trim().toLowerCase()
        const summary = this.activeSummary()

        return this.rawListings()
            .filter((item) => {
                if (summary === "MANAGEMENT" && !item.roles.includes("MANAGEMENT")) {
                    return false
                }

                if (summary === "AGENT" && !item.roles.includes("AGENT")) {
                    return false
                }

                if (!q) {
                    return true
                }

                return (
                    item.name.toLowerCase().includes(q) ||
                    item.address.toLowerCase().includes(q) ||
                    String(item.id).includes(q)
                )
            })
            .sort((a, b) => b.id - a.id)
    })

    ngOnInit() {
        this.loadListings()
    }

    loadListings() {
        this.loading.set(true)
        this.err.set("")

        this.listingsService
            .getMyListings()
            .pipe(
                catchError((error) => {
                    this.err.set(error?.error?.message || "Không thể tải danh sách nhà")

                    return of<GetListingsRes>({
                        listings: [],
                    })
                }),
                finalize(() => {
                    this.loading.set(false)
                })
            )
            .subscribe((res) => {
                this.rawListings.set((res.listings || []).map((item) => this.toViewItem(item)))
            })
    }

    setSummary(value: SummaryKey) {
        this.activeSummary.set(value)
    }

    clearFilters() {
        this.keyword.set("")
        this.activeSummary.set("ALL")
    }

    goToRolePage(item: ListingViewItem, role: ListingRole) {
        if (role === "MANAGEMENT") {
            this.router.navigate(["/manager/listings", item.id])
            return
        }

        if (role === "AGENT") {
            this.router.navigate(["/agent/listings", item.id])
        }
    }

    trackByListingId(_: number, item: ListingViewItem) {
        return item.id
    }

    private toViewItem(item: ListingDto): ListingViewItem {
        return {
            id: item.id,
            name: item.name?.trim() || "Chưa có tên nhà",
            address: item.address?.trim() || "Chưa có địa chỉ",
            capacity: item.capacity ?? null,
            ...(item.created_at ? { createdAt: item.created_at } : {}),
            roles: [...(item.roles || [])],
        }
    }
}