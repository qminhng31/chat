import {
    ChangeDetectorRef,
    Component,
    inject
} from "@angular/core"

@Component({
    selector: "app-success-toast",
    standalone: true,
    templateUrl: "./success-toast.component.html",
})
export class SuccessToastComponent {

    private cdr = inject(ChangeDetectorRef)

    message = ""
    private timer: any = null

    show(msg: string) {
        this.message = msg

        if (this.timer) clearTimeout(this.timer)

        this.timer = setTimeout(() => {
            this.clear()
        }, 5000)

        this.cdr.markForCheck()
    }

    clear() {
        this.message = ""

        if (this.timer) clearTimeout(this.timer)
        this.timer = null

        this.cdr.markForCheck()
    }
}