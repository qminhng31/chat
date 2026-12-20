import { CommonModule } from "@angular/common"
import {
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    EventEmitter,
    Input,
    OnDestroy,
    OnInit,
    Output,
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
    ListingsService,
    ListingMembersRes,
    MemberType,
} from "../../../../services/listings.service"
import { UserService } from "../../../../services/users.service"
import { UserCardComponent } from "../../util/user-card/user-card.component"
import { ClickOutsideDirective } from "../../../directives/click-outside.directive"

type MemberRole = "MANAGER" | "AGENT"

type ManagerPermissions = {
    canManageCalendar?: boolean
    canOverrideConflict?: boolean
    canSetPrice?: boolean
    canManageBookingRequests?: boolean
    canManageHoldRequests?: boolean
    canManageAgents?: boolean
}

type ListingMember = {
    userCode: string
    role: MemberRole
    createdAt?: string
    status?: "ACTIVE" | "INACTIVE"
    permissions?: ManagerPermissions
    canBeRemoved?: boolean
}

@Component({
    selector: "app-listing-members",
    standalone: true,
    imports: [
        CommonModule,
        FormsModule,
        UserCardComponent,
        ClickOutsideDirective,
    ],
    templateUrl: "./members.component.html",
})
export class ListingMembersComponent implements OnInit, OnDestroy {
    private listingsService = inject(ListingsService)
    private userService = inject(UserService)
    private cdr = inject(ChangeDetectorRef)

    private membersSearch$ = new Subject<void>()
    private destroy$ = new Subject<void>()
    private refreshTimer: ReturnType<typeof setTimeout> | null = null

    @Input() listingId!: number
    @Input() role: string = ""
    @Input() permissions: any | null = null
    @Input() hostUserCode: string | null = null

    @Output() toast = new EventEmitter<string>()
    @Output() preview = new EventEmitter<string>()
    @Output() openActivity = new EventEmitter<string>()
    @Output() openChat = new EventEmitter<string>()
    @Output() membersChanged = new EventEmitter<void>()

    memberKeyword = ""
    memberKeywordApplied = ""

    memberTab: "all" | "managers" | "agents" = "all"

    membersLoading = false
    membersReloading = false
    membersErr = ""

    managers: ListingMember[] = []
    agents: ListingMember[] = []

    membersPage = 1
    membersPageSize = 6
    membersPageSizeOptions: number[] = [3, 4, 6, 10, 20, 50, 100]

    membersTotalAll = 0
    membersTotalManagers = 0
    membersTotalAgents = 0
    membersTotal = 0
    membersTotalPages = 1

    showAddMenu = false
    showAddManager = false
    showAddAgent = false

    addManagerCode = ""
    addAgentCode = ""

    checkingManager = false
    managerCheckErr = ""
    managerCandidateCode: string | null = null

    checkingAgent = false
    agentCheckErr = ""
    agentCandidateCode: string | null = null

    editingManager: ListingMember | null = null
    editPermErr = ""
    editingManagerOriginalPerm: ManagerPermissions | null = null

    openMemberMenuKey: string | null = null

    managerPermKeys: (keyof ManagerPermissions)[] = [
        "canManageCalendar",
        "canOverrideConflict",
        "canManageBookingRequests",
        "canManageHoldRequests",
        "canSetPrice",
        "canManageAgents",
    ]

    ngOnInit() {
        if (!this.listingId) return
        this.loadMembers()
        this.triggerMembersSearch()
    }

    ngOnDestroy() {
        if (this.refreshTimer) {
            clearTimeout(this.refreshTimer)
            this.refreshTimer = null
        }

        this.destroy$.next()
        this.destroy$.complete()
    }

    get adminOrHost(): boolean {
        return this.role === "ADMIN" || this.role === "HOST"
    }

    get canManageAgents(): boolean {
        if (this.role === "ADMIN" || this.role === "HOST") return true
        if (this.role === "MANAGER" && !!this.permissions?.canManageAgents) return true
        return false
    }

    private get selectedMemberType(): MemberType {
        if (this.memberTab === "managers") return "manager"
        if (this.memberTab === "agents") return "agent"
        return "all"
    }

    // ===== list pipeline =====

    private triggerMembersSearch() {
        this.membersSearch$.next()
    }

    private loadMembers() {
        this.membersSearch$
            .pipe(
                debounceTime(10),
                tap(() => {
                    this.membersErr = ""
                    this.membersLoading = true
                    this.cdr.markForCheck()
                }),
                switchMap(() => {
                    const kw = String(this.memberKeyword || "").trim()
                    this.memberKeywordApplied = kw

                    return this.listingsService
                        .getMembers(this.listingId, {
                            keyword: kw,
                            page: this.membersPage,
                            limit: this.membersPageSize,
                            memberType: this.selectedMemberType,
                        })
                        .pipe(
                            catchError((err) => {
                                this.membersErr =
                                    err?.error?.message || "Không tải được danh sách thành viên"

                                return of({
                                    listingId: this.listingId,
                                    keyword: kw || undefined,
                                    memberType: this.selectedMemberType,
                                    page: this.membersPage,
                                    limit: this.membersPageSize,
                                    totalAll: 0,
                                    totalManagers: 0,
                                    totalAgents: 0,
                                    total: 0,
                                    totalPages: 1,
                                    items: [],
                                } as ListingMembersRes)
                            }),
                            finalize(() => {
                                this.membersLoading = false
                                this.membersReloading = false
                                this.cdr.markForCheck()
                            })
                        )
                }),
                takeUntil(this.destroy$)
            )
            .subscribe((res: ListingMembersRes) => {
                this.applyMembersResponse(res)
                this.cdr.markForCheck()
            })
    }

    private applyMembersResponse(res: ListingMembersRes) {
        this.membersTotalAll = Number(res.totalAll || 0)
        this.membersTotalManagers = Number(res.totalManagers || 0)
        this.membersTotalAgents = Number(res.totalAgents || 0)
        this.membersTotal = Number(res.total || 0)
        this.membersTotalPages = Math.max(1, Number(res.totalPages || 1))

        const rows: ListingMember[] = (res.items || []).map((x) => ({
            userCode: x.userCode,
            role: x.role,
            status: x.status,
            createdAt: x.createdAt,
            permissions: x.permissions,
        }))

        this.managers = rows
            .filter((x) => x.role === "MANAGER")
            .map((x) => this.mapManagerItem(x))

        this.agents = rows
            .filter((x) => x.role === "AGENT")
            .map((x) => this.mapAgentItem(x))

        if (
            this.managerCandidateCode &&
            this.isAlreadyInManagers(this.managerCandidateCode)
        ) {
            this.clearManagerCheck()
        }

        if (
            this.agentCandidateCode &&
            this.isAlreadyInAgents(this.agentCandidateCode)
        ) {
            this.clearAgentCheck()
        }
    }

    private mapManagerItem(x: ListingMember): ListingMember {
        return {
            ...x,
            canBeRemoved: this.adminOrHost,
        }
    }

    private mapAgentItem(x: ListingMember): ListingMember {
        const code = String(x.userCode || "").trim()
        const hostCode = String(this.hostUserCode || "").trim()

        return {
            ...x,
            canBeRemoved: this.canManageAgents && !!code && code !== hostCode,
        }
    }

    // ===== menus =====

    private buildMemberMenuKey(userCode: string, role: MemberRole): string {
        return `${role}:${String(userCode || "").trim()}`
    }

    toggleMemberMenu(userCode: string, role: MemberRole) {
        const key = this.buildMemberMenuKey(userCode, role)
        if (!key) return

        this.openMemberMenuKey =
            this.openMemberMenuKey === key ? null : key
    }

    closeMemberMenu() {
        this.openMemberMenuKey = null
    }

    isMemberMenuOpen(userCode: string, role: MemberRole): boolean {
        return this.openMemberMenuKey === this.buildMemberMenuKey(userCode, role)
    }

    toggleAddMenu() {
        this.showAddMenu = !this.showAddMenu
    }

    closeAddMenu() {
        this.showAddMenu = false
    }

    openMemberChat(userCode: string) {
        const code = String(userCode || "").trim()
        if (!code) return

        this.closeMemberMenu()
        this.openChat.emit(code)
    }

    openUserActivity(userCode: string) {
        this.closeMemberMenu()
        this.openActivity.emit(userCode)
    }

    openPreview(url: string) {
        this.preview.emit(url)
    }

    // ===== filters / paging / refresh =====

    searchMembers() {
        if (this.membersLoading) return

        this.membersPage = 1
        this.closeMemberMenu()
        this.triggerMembersSearch()
    }

    clearMemberSearch() {
        if (this.membersLoading) return

        this.memberKeyword = ""
        this.membersPage = 1
        this.closeMemberMenu()
        this.triggerMembersSearch()
    }

    onMembersChangePageSize(n: number) {
        this.membersPageSize = Number(n) || 20
        this.membersPage = 1
        this.closeMemberMenu()
        this.triggerMembersSearch()
    }

    onMemberTabChange(tab: "all" | "managers" | "agents") {
        if (this.memberTab === tab) return

        this.memberTab = tab
        this.membersPage = 1
        this.closeMemberMenu()
        this.triggerMembersSearch()
    }

    goMembersPrev() {
        if (this.membersPage <= 1) return

        this.membersPage--
        this.closeMemberMenu()
        this.triggerMembersSearch()
    }

    goMembersNext() {
        if (this.membersPage >= this.membersTotalPages) return

        this.membersPage++
        this.closeMemberMenu()
        this.triggerMembersSearch()
    }

    refreshMembers() {
        if (this.membersLoading || this.membersReloading) return

        if (this.refreshTimer) {
            clearTimeout(this.refreshTimer)
            this.refreshTimer = null
        }

        this.membersErr = ""
        this.closeMemberMenu()
        this.membersReloading = true
        this.cdr.markForCheck()

        this.refreshTimer = setTimeout(() => {
            this.refreshTimer = null
            this.triggerMembersSearch()
        }, 300)
    }

    // ===== add dialogs =====

    openAddManager() {
        if (!this.adminOrHost) return

        this.closeAddMenu()
        this.closeMemberMenu()
        this.showAddManager = true
        this.addManagerCode = ""
        this.clearManagerCheck()
    }

    closeAddManager() {
        this.showAddManager = false
        this.addManagerCode = ""
        this.clearManagerCheck()
    }

    openAddAgent() {
        if (!this.canManageAgents) return

        this.closeAddMenu()
        this.closeMemberMenu()
        this.showAddAgent = true
        this.addAgentCode = ""
        this.clearAgentCheck()
    }

    closeAddAgent() {
        this.showAddAgent = false
        this.addAgentCode = ""
        this.clearAgentCheck()
    }

    clearManagerCheck() {
        this.managerCheckErr = ""
        this.managerCandidateCode = null
    }

    clearAgentCheck() {
        this.agentCheckErr = ""
        this.agentCandidateCode = null
    }

    checkManager() {
        if (!this.adminOrHost) return

        const code = this.addManagerCode.trim()
        if (!code) return

        if (code === this.hostUserCode) {
            this.managerCandidateCode = null
            this.managerCheckErr = "Không thể thêm chủ nhà làm quản lý"
            this.cdr.markForCheck()
            return
        }

        if (this.isAlreadyInManagers(code)) {
            this.managerCandidateCode = null
            this.managerCheckErr = `Người dùng ${code} đã có trong danh sách ${this.existingRoleLabel(code)}`
            this.cdr.markForCheck()
            return
        }

        this.checkingManager = true
        this.managerCheckErr = ""
        this.managerCandidateCode = null
        this.cdr.markForCheck()

        this.userService
            .getByCode(code)
            .pipe(takeUntil(this.destroy$))
            .subscribe({
                next: (u: any) => {
                    this.managerCandidateCode = u.code
                    this.checkingManager = false
                    this.cdr.markForCheck()
                },
                error: (e: any) => {
                    this.managerCandidateCode = null
                    this.managerCheckErr = e?.error?.message || "Không tìm thấy người dùng"
                    this.checkingManager = false
                    this.cdr.markForCheck()
                },
            })
    }

    checkAgent() {
        if (!this.canManageAgents) return

        const code = this.addAgentCode.trim()
        if (!code) return

        if (code === this.hostUserCode) {
            this.agentCandidateCode = null
            this.agentCheckErr = "Không thể thêm chủ nhà làm môi giới"
            this.cdr.markForCheck()
            return
        }

        if (this.isAlreadyInAgents(code)) {
            this.agentCandidateCode = null
            this.agentCheckErr = `Người dùng ${code} đã có trong danh sách ${this.existingRoleLabel(code)}`
            this.cdr.markForCheck()
            return
        }

        this.checkingAgent = true
        this.agentCheckErr = ""
        this.agentCandidateCode = null
        this.cdr.markForCheck()

        this.userService
            .getByCode(code)
            .pipe(takeUntil(this.destroy$))
            .subscribe({
                next: (u: any) => {
                    this.agentCandidateCode = u.code
                    this.checkingAgent = false
                    this.cdr.markForCheck()
                },
                error: (e: any) => {
                    this.agentCandidateCode = null
                    this.agentCheckErr = e?.error?.message || "Không tìm thấy người dùng"
                    this.checkingAgent = false
                    this.cdr.markForCheck()
                },
            })
    }

    addManager() {
        if (!this.adminOrHost) return

        const code = (this.addManagerCode || "").trim()
        if (!code) return

        this.membersErr = ""
        this.membersLoading = true
        this.closeMemberMenu()
        this.cdr.markForCheck()

        this.listingsService
            .addMember(this.listingId, { code, role: "MANAGER" })
            .pipe(
                takeUntil(this.destroy$),
                finalize(() => {
                    this.membersLoading = false
                    this.cdr.markForCheck()
                })
            )
            .subscribe({
                next: () => {
                    this.toast.emit(`Đã thêm quản lý ${this.managerCandidateCode}`)
                    this.showAddManager = false
                    this.addManagerCode = ""
                    this.managerCandidateCode = null
                    this.membersPage = 1
                    this.membersChanged.emit()
                    this.triggerMembersSearch()
                },
                error: (err: any) => {
                    this.membersErr = err?.error?.message || "Thêm quản lý thất bại"
                    this.cdr.markForCheck()
                },
            })
    }

    addAgent() {
        if (!this.canManageAgents) return

        const code = (this.addAgentCode || "").trim()
        if (!code) return

        this.membersErr = ""
        this.membersLoading = true
        this.closeMemberMenu()
        this.cdr.markForCheck()

        this.listingsService
            .addMember(this.listingId, { code, role: "AGENT" })
            .pipe(
                takeUntil(this.destroy$),
                finalize(() => {
                    this.membersLoading = false
                    this.cdr.markForCheck()
                })
            )
            .subscribe({
                next: () => {
                    this.toast.emit(`Đã thêm môi giới ${this.agentCandidateCode}`)
                    this.showAddAgent = false
                    this.addAgentCode = ""
                    this.agentCandidateCode = null
                    this.membersPage = 1
                    this.membersChanged.emit()
                    this.triggerMembersSearch()
                },
                error: (err: any) => {
                    this.membersErr = err?.error?.message || "Thêm môi giới thất bại"
                    this.cdr.markForCheck()
                },
            })
    }

    // ===== row actions =====

    removeMember(userCode: string, role: MemberRole) {
        const canRemoveManager = this.adminOrHost
        const canRemoveAgent = this.canManageAgents
        const hostCode = String(this.hostUserCode || "").trim()
        const code = String(userCode || "").trim()

        if (role === "MANAGER" && !canRemoveManager) return
        if (role === "AGENT" && !canRemoveAgent) return
        if (role === "AGENT" && hostCode && code === hostCode) return

        if (!confirm(`Xóa ${role === "MANAGER" ? "quản lý" : "môi giới"} ${userCode} khỏi nhà này?`)) return

        this.membersErr = ""
        this.membersLoading = true
        this.closeMemberMenu()
        this.cdr.markForCheck()

        this.listingsService
            .removeMember(this.listingId, userCode, role)
            .pipe(
                takeUntil(this.destroy$),
                finalize(() => {
                    this.membersLoading = false
                    this.cdr.markForCheck()
                })
            )
            .subscribe({
                next: () => {
                    const roleLabel = role === "MANAGER" ? "quản lý" : "môi giới"
                    this.toast.emit(`Đã xóa ${roleLabel} ${userCode}`)
                    this.membersPage = 1
                    this.membersChanged.emit()
                    this.triggerMembersSearch()
                },
                error: (err: any) => {
                    this.membersErr = err?.error?.message || "Xóa thất bại"
                    this.cdr.markForCheck()
                },
            })
    }

    openEditManagerPerm(m: ListingMember) {
        if (!this.adminOrHost) return

        this.closeMemberMenu()
        this.editPermErr = ""

        const orig = { ...(m.permissions || {}) }
        this.editingManagerOriginalPerm = orig

        this.editingManager = {
            ...m,
            permissions: { ...orig },
        }

        this.cdr.markForCheck()
    }

    cancelEditManagerPerm() {
        this.editingManager = null
        this.editingManagerOriginalPerm = null
        this.editPermErr = ""
        this.cdr.markForCheck()
    }

    togglePerm(key: keyof ManagerPermissions, ev: Event) {
        if (!this.editingManager) return

        const checked = (ev.target as HTMLInputElement).checked
        this.editingManager.permissions = this.editingManager.permissions || {}
        this.editingManager.permissions[key] = checked
    }

    saveManagerPerm() {
        if (!this.adminOrHost) return
        if (!this.editingManager) return

        this.editPermErr = ""

        const patch = this.buildPermissionsPatch(
            this.editingManagerOriginalPerm,
            this.editingManager.permissions || {}
        )

        if (Object.keys(patch).length === 0) {
            this.editPermErr = "Chưa có thay đổi nào"
            this.cdr.markForCheck()
            return
        }

        this.membersErr = ""
        this.membersLoading = true
        this.closeMemberMenu()
        this.cdr.markForCheck()

        this.listingsService
            .updateManagerPermissions(this.listingId, this.editingManager.userCode, patch)
            .pipe(
                takeUntil(this.destroy$),
                finalize(() => {
                    this.membersLoading = false
                    this.cdr.markForCheck()
                })
            )
            .subscribe({
                next: () => {
                    this.toast.emit(`Đã cập nhật quyền cho quản lý ${this.editingManager?.userCode}`)
                    this.cancelEditManagerPerm()
                    this.membersPage = 1
                    this.membersChanged.emit()
                    this.triggerMembersSearch()
                },
                error: (err: any) => {
                    this.editPermErr = err?.error?.message || "Cập nhật quyền thất bại"
                    this.cdr.markForCheck()
                },
            })
    }

    // ===== helpers =====

    private buildPermissionsPatch(
        original?: ManagerPermissions | null,
        current?: ManagerPermissions | null
    ): Partial<ManagerPermissions> {
        const o = original || {}
        const c = current || {}

        const keys: (keyof ManagerPermissions)[] = [
            "canManageCalendar",
            "canOverrideConflict",
            "canSetPrice",
            "canManageBookingRequests",
            "canManageHoldRequests",
            "canManageAgents",
        ]

        const patch: Partial<ManagerPermissions> = {}

        for (const k of keys) {
            const ov = !!(o as any)[k]
            const cv = !!(c as any)[k]
            if (ov !== cv) (patch as any)[k] = cv
        }

        return patch
    }

    permLabel(key: keyof ManagerPermissions): string {
        const map: Record<string, string> = {
            canManageCalendar: "Đặt/khóa lịch",
            canOverrideConflict: "Xử lý xung đột lịch",
            canSetPrice: "Quản lý giá",
            canManageBookingRequests: "Xử lý yêu cầu đặt lịch",
            canManageHoldRequests: "Xử lý yêu cầu giữ lịch",
            canManageAgents: "Thêm/xóa môi giới",
        }

        return map[key] || key
    }

    managerPermChips(p?: ManagerPermissions): string[] {
        if (!p) return []

        return this.managerPermKeys
            .filter((k) => p[k])
            .map((k) => this.permLabel(k))
    }

    private isAlreadyInManagers(code: string): boolean {
        const c = (code || "").trim()
        if (!c) return false
        return this.managers.some((m) => m.userCode === c)
    }

    private isAlreadyInAgents(code: string): boolean {
        const c = (code || "").trim()
        if (!c) return false
        return this.agents.some((a) => a.userCode === c)
    }

    private existingRoleLabel(code: string): string {
        const c = (code || "").trim()
        if (!c) return ""

        if (this.managers.some((m) => m.userCode === c)) return "quản lý"
        if (this.agents.some((a) => a.userCode === c)) return "môi giới"
        return "thành viên"
    }

    private getHostUserCode(): string {
        return String(this.hostUserCode || "").trim()
    }
}
