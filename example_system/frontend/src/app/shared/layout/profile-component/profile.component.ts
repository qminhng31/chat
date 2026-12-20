import { CommonModule } from "@angular/common"
import {
    Component,
    ElementRef,
    EventEmitter,
    HostListener,
    Input,
    Output,
    ViewChild,
} from "@angular/core"

export type ProfileUser = {
    code: string
    fullName: string
    avatarUrl?: string | null
}

@Component({
    standalone: true,
    selector: "app-profile",
    imports: [CommonModule],
    templateUrl: "./profile.component.html",
})
export class ProfileComponent {
    @Input()
    user: ProfileUser | null | undefined = undefined

    @Output() openAvatarDialog = new EventEmitter<void>()
    @Output() editProfile = new EventEmitter<void>()
    @Output() loginDevices = new EventEmitter<void>()
    @Output() changePassword = new EventEmitter<void>()
    @Output() logout = new EventEmitter<void>()

    @ViewChild("menuWrap")
    menuWrap?: ElementRef<HTMLElement>

    menuOpen = false

    toggleMenu() {
        if (!this.user) return
        this.menuOpen = !this.menuOpen
    }

    closeMenu() {
        this.menuOpen = false
    }

    avatarDialogClick() {
        this.closeMenu()
        this.openAvatarDialog.emit()
    }

    editProfileClick() {
        this.closeMenu()
        this.editProfile.emit()
    }

    loginDevicesClick() {
        this.closeMenu()
        this.loginDevices.emit()
    }

    changePasswordClick() {
        this.closeMenu()
        this.changePassword.emit()
    }

    logoutClick() {
        this.closeMenu()
        this.logout.emit()
    }

    @HostListener("document:click", ["$event"])
    onDocumentClick(event: MouseEvent) {
        const target = event.target as Node | null
        if (!target) return
        if (!this.menuWrap?.nativeElement.contains(target)) {
            this.closeMenu()
        }
    }

    @HostListener("document:keydown.escape")
    onEscape() {
        this.closeMenu()
    }
}
