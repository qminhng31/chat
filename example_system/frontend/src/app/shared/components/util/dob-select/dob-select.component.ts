import { CommonModule } from '@angular/common'
import {
    Component,
    EventEmitter,
    Input,
    OnChanges,
    Output,
    SimpleChanges,
} from '@angular/core'
import { FormsModule } from '@angular/forms'

@Component({
    standalone: true,
    selector: 'app-dob-select',
    imports: [CommonModule, FormsModule],
    templateUrl: './dob-select.component.html',
})
export class DobSelectComponent implements OnChanges {
    @Input() value: string | null | undefined = ''
    @Input() disabled = false
    @Input() invalid = false

    @Output() valueChange = new EventEmitter<string>()

    days: number[] = []
    months: number[] = Array.from({ length: 12 }, (_, i) => i + 1)
    years: number[] = []

    day = ''
    month = ''
    year = ''

    constructor() {
        const currentYear = new Date().getFullYear()
        this.years = Array.from({ length: 100 }, (_, i) => currentYear - i)
        this.refreshDays()
    }

    ngOnChanges(changes: SimpleChanges) {
        if (changes['value']) {
            this.applyValue(this.value || '')
        }
    }

    onDayChange(v: string) {
        this.day = v
        this.emitValue()
    }

    onMonthChange(v: string) {
        this.month = v
        this.refreshDays()
        this.emitValue()
    }

    onYearChange(v: string) {
        this.year = v
        this.refreshDays()
        this.emitValue()
    }

    private applyValue(value: string) {
        if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
            this.day = ''
            this.month = ''
            this.year = ''
            this.refreshDays()
            return
        }

        const [year, month, day] = value.split('-')

        this.year = String(Number(year))
        this.month = String(Number(month))
        this.refreshDays()
        this.day = String(Number(day))
    }

    private refreshDays() {
        const month = Number(this.month)
        const year = Number(this.year)

        const totalDays =
            month && year
                ? new Date(year, month, 0).getDate()
                : 31

        this.days = Array.from({ length: totalDays }, (_, i) => i + 1)

        const currentDay = Number(this.day)
        if (currentDay > totalDays) {
            this.day = ''
        }
    }

    private emitValue() {
        const day = Number(this.day)
        const month = Number(this.month)
        const year = Number(this.year)

        if (!day || !month || !year) {
            this.valueChange.emit('')
            return
        }

        const date = new Date(year, month - 1, day)

        const isValid =
            date.getFullYear() === year &&
            date.getMonth() === month - 1 &&
            date.getDate() === day

        if (!isValid) {
            this.valueChange.emit('')
            return
        }

        const dob = [
            String(year).padStart(4, '0'),
            String(month).padStart(2, '0'),
            String(day).padStart(2, '0'),
        ].join('-')

        this.valueChange.emit(dob)
    }
}