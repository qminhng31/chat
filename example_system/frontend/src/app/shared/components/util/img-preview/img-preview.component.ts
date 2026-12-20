import { CommonModule } from "@angular/common"
import {
    ChangeDetectorRef,
    Component,
    inject,
} from "@angular/core"

@Component({
    selector: "app-img-preview",
    standalone: true,
    imports: [CommonModule],
    templateUrl: "./img-preview.component.html",
})
export class ImgPreviewComponent {
    private cdr = inject(ChangeDetectorRef)

    openState = false
    url: string | null = null

    open(url: string) {
        const u = String(url || "").trim()
        if (!u) return
        this.url = u
        this.openState = true
        this.cdr.markForCheck()
    }

    close() {
        if (!this.openState) return
        this.openState = false
        this.url = null
        this.cdr.markForCheck()
    }
}