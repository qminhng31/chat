import { CommonModule } from "@angular/common"
import {
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnDestroy,
  Output,
  ViewChild,
} from "@angular/core"

@Component({
  standalone: true,
  selector: "app-avatar-dialog",
  imports: [CommonModule],
  templateUrl: "./avatar-dialog.component.html",
})
export class AvatarDialogComponent implements OnDestroy {
  @Input() avatarUrl: string | null = null
  @Input() saving = false
  @Input() submitError: string | null = null

  @Output() close = new EventEmitter<void>()
  @Output() save = new EventEmitter<File>()
  @Output() preview = new EventEmitter<string>()

  @ViewChild("avatarInput")
  avatarInput?: ElementRef<HTMLInputElement>

  pendingAvatarFile: File | null = null
  pendingAvatarPreviewUrl: string | null = null

  ngOnDestroy() {
    this.cleanupPendingAvatarPreview()
  }

  get displayedAvatarUrl(): string | null {
    return this.pendingAvatarPreviewUrl || this.avatarUrl
  }

  chooseAvatarFile() {
    this.avatarInput?.nativeElement.click()
  }

  onAvatarFilePicked(event: Event) {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0] || null
    if (!file) return

    this.cleanupPendingAvatarPreview()
    this.pendingAvatarFile = file
    this.pendingAvatarPreviewUrl = URL.createObjectURL(file)
  }

  onClose() {
    if (this.saving) return
    this.close.emit()
  }

  onSave() {
    if (!this.pendingAvatarFile || this.saving) return
    this.save.emit(this.pendingAvatarFile)
  }

  onPreview() {
    if (!this.displayedAvatarUrl) return
    this.preview.emit(this.displayedAvatarUrl)
  }

  private cleanupPendingAvatarPreview() {
    if (this.pendingAvatarPreviewUrl) {
      URL.revokeObjectURL(this.pendingAvatarPreviewUrl)
    }
    this.pendingAvatarPreviewUrl = null
  }
}
