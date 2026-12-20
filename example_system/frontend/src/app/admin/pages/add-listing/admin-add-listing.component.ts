import { Component, inject } from '@angular/core'
import { CommonModule } from '@angular/common'
import {
    FormBuilder,
    ReactiveFormsModule,
    Validators,
} from '@angular/forms'
import { Router } from '@angular/router'
import { AdminListingsService } from '../../../services/admin-listings.service'
import { UserService } from '../../../services/users.service'
import { ChangeDetectorRef } from '@angular/core'
import { finalize } from 'rxjs/operators'
import { priceValidator } from '../../../shared/validators/price.validator'
import { AutoSelectOnFirstClickDirective } from '../../../shared/directives/auto-select-on-first-click.directive'
import { UserCardComponent } from '../../../shared/components/util/user-card/user-card.component'
import { NumberSeparatorDirective } from '../../../shared/directives/number-separator.directive'

@Component({
    standalone: true,
    selector: 'app-add-listing',
    imports: [
        CommonModule,
        ReactiveFormsModule,
        AutoSelectOnFirstClickDirective,
        NumberSeparatorDirective,
        UserCardComponent
    ],
    templateUrl: './admin-add-listing.component.html',
})
export class AdminAddListingComponent {
    private fb = inject(FormBuilder)
    private service = inject(AdminListingsService)
    private userService = inject(UserService)
    private cdr = inject(ChangeDetectorRef)
    private router = inject(Router)

    submitted = false
    loading = false
    err = ''
    success = false
    successMsg = ''

    form = this.fb.group({
        name: ['', Validators.required],
        address: ['', Validators.required],
        locationLink: ['', [
            Validators.maxLength(1024),
            Validators.pattern(/^$|^https?:\/\/.+/i),
        ]],
        image: this.fb.control<File | null>(
            null,
            Validators.required
        ),
        hostUserCode: this.fb.control<string | null>(
            null,
            Validators.required
        ),
        contactUserCode: this.fb.control<string | null>(
            null,
            Validators.required
        ),


        capacity: this.fb.control<number | null>(null, [
            Validators.required,
            Validators.min(1),
            Validators.max(100)
        ]),
        checkInTime: this.fb.control<string | null>(null, [
            Validators.required,
        ]),
        checkOutTime: this.fb.control<string | null>(null, [
            Validators.required,
        ]),
        minimumNights: this.fb.control<number | null>(null, [
            Validators.required,
            Validators.min(1),
            Validators.max(365),
        ]),
        maximumNights: this.fb.control<number | null>(null, [
            Validators.required,
            Validators.min(1),
            Validators.max(365),
        ]),
        bedroomCount: this.fb.control<number | null>(null, [
            Validators.required,
            Validators.min(0),
            Validators.max(100),
        ]),
        bathroomCount: this.fb.control<number | null>(null, [
            Validators.required,
            Validators.min(0),
            Validators.max(100),
        ]),
        bedroomConfig: [''],
        hasSwimmingPool: this.fb.control<boolean>(false, {
            nonNullable: true,
        }),
        hasKitchen: this.fb.control<boolean>(false, {
            nonNullable: true,
        }),
        hasKitchenUtensils: this.fb.control<boolean>(false, {
            nonNullable: true,
        }),
        hasDiningUtensils: this.fb.control<boolean>(false, {
            nonNullable: true,
        }),
        hasWashingMachine: this.fb.control<boolean>(false, {
            nonNullable: true,
        }),
        allowsPets: this.fb.control<boolean>(false, {
            nonNullable: true,
        }),
        parkingSlotCount: this.fb.control<number | null>(null, [
            Validators.required,
            Validators.min(0),
            Validators.max(100),
        ]),
        note: [''],

        paymentType: this.fb.control<'AUTO' | 'MANUAL' | null>(
            null,
            { validators: Validators.required }
        ),
        paymentInfo: ['', Validators.required],
        paymentInfoImage: this.fb.control<File | null>(null),

        bookingDepositPercent: this.fb.control<number | null>(null, [
            Validators.required,
            Validators.min(0),
            Validators.max(100),
        ]),
        holdDepositPercent: this.fb.control<number | null>(null, [
            Validators.required,
            Validators.min(0),
            Validators.max(100),
        ]),
        defaultCommissionPercent: this.fb.control<number | null>(null, [
            Validators.required,
            Validators.min(0),
            Validators.max(100),
        ]),

        defaultWeekdayPrices: this.fb.group({
            '1': this.fb.control<string | number | null>(null, [
                Validators.required,
                priceValidator,
            ]),
            '2': this.fb.control<string | number | null>(null, [
                Validators.required,
                priceValidator,
            ]),
            '3': this.fb.control<string | number | null>(null, [
                Validators.required,
                priceValidator,
            ]),
            '4': this.fb.control<string | number | null>(null, [
                Validators.required,
                priceValidator,
            ]),
            '5': this.fb.control<string | number | null>(null, [
                Validators.required,
                priceValidator,
            ]),
            '6': this.fb.control<string | number | null>(null, [
                Validators.required,
                priceValidator,
            ]),
            '7': this.fb.control<string | number | null>(null, [
                Validators.required,
                priceValidator,
            ]),
        }),
    })

    imagePreviewUrl: string | null = null
    paymentInfoImagePreviewUrl: string | null = null

    hostLookup = this.fb.control('', { nonNullable: true })
    checkingHost = false
    hostLookupErr = ''
    hostCandidate: any | null = null
    selectedHost: any | null = null

    contactLookup = this.fb.control('', { nonNullable: true })
    checkingContact = false
    contactLookupErr = ''
    contactCandidate: any | null = null
    selectedContact: any | null = null

    constructor() {
        this.form.valueChanges.subscribe(() => {
            if (this.err) {
                this.err = ''
                this.cdr.markForCheck()
            }
        })
    }

    // ===== host + contact =====
    checkHost() {
        const code = this.hostLookup.value.trim()
        this.hostLookupErr = ''
        this.hostCandidate = null

        if (!code) {
            this.hostLookupErr = 'Vui lòng nhập mã người dùng của chủ nhà'
            this.cdr.markForCheck()
            return
        }

        this.checkingHost = true
        this.cdr.markForCheck()

        this.userService.getByCode(code).subscribe({
            next: (user) => {
                this.hostCandidate = user
                this.checkingHost = false
                this.cdr.markForCheck()
            },
            error: () => {
                this.hostLookupErr = 'Không tìm thấy người dùng'
                this.checkingHost = false
                this.cdr.markForCheck()
            }
        })
    }

    selectHost() {
        if (!this.hostCandidate) return

        this.selectedHost = this.hostCandidate

        this.form.controls.hostUserCode.setValue(this.hostCandidate.code)
        this.form.controls.hostUserCode.markAsTouched()
        this.form.controls.hostUserCode.updateValueAndValidity()

        this.hostCandidate = null
        this.hostLookup.setValue('')
        this.hostLookupErr = ''

        this.cdr.markForCheck()
    }

    clearHost() {
        this.selectedHost = null
        this.form.controls.hostUserCode.setValue(null)
        this.form.controls.hostUserCode.markAsTouched()
        this.form.controls.hostUserCode.updateValueAndValidity()
        this.cdr.markForCheck()
    }

    checkContact() {
        const code = this.contactLookup.value.trim()
        this.contactLookupErr = ''
        this.contactCandidate = null

        if (!code) {
            this.contactLookupErr = 'Vui lòng nhập mã người dùng của người liên hệ'
            this.cdr.markForCheck()
            return
        }

        this.checkingContact = true
        this.cdr.markForCheck()

        this.userService.getByCode(code).subscribe({
            next: (user) => {
                this.contactCandidate = user
                this.checkingContact = false
                this.cdr.markForCheck()
            },
            error: () => {
                this.contactLookupErr = 'Không tìm thấy người liên hệ'
                this.checkingContact = false
                this.cdr.markForCheck()
            }
        })
    }

    selectContact() {
        if (!this.contactCandidate) return

        this.selectedContact = this.contactCandidate

        this.form.controls.contactUserCode.setValue(this.contactCandidate.code)
        this.form.controls.contactUserCode.markAsTouched()
        this.form.controls.contactUserCode.updateValueAndValidity()

        this.contactCandidate = null
        this.contactLookup.setValue('')
        this.contactLookupErr = ''

        this.cdr.markForCheck()
    }

    clearContact() {
        this.selectedContact = null
        this.form.controls.contactUserCode.setValue(null)
        this.form.controls.contactUserCode.markAsTouched()
        this.form.controls.contactUserCode.updateValueAndValidity()

        this.contactCandidate = null
        this.contactLookup.setValue('')
        this.contactLookupErr = ''

        this.cdr.markForCheck()
    }

    // ===== images =====
    private setPreview(file: File | null, target: 'image' | 'paymentInfoImage') {
        if (!file) {
            if (target === 'image') this.imagePreviewUrl = null
            else this.paymentInfoImagePreviewUrl = null
            return
        }

        const reader = new FileReader()
        reader.onload = () => {
            const url = typeof reader.result === 'string' ? reader.result : null
            if (target === 'image') this.imagePreviewUrl = url
            else this.paymentInfoImagePreviewUrl = url
            this.cdr.markForCheck()
        }
        reader.readAsDataURL(file)
    }

    clearImage(
        field: 'image' | 'paymentInfoImage',
        input: HTMLInputElement
    ) {
        this.form.get(field)?.setValue(null)
        input.value = ''

        if (field === 'image') {
            this.imagePreviewUrl = null
        } else {
            this.paymentInfoImagePreviewUrl = null
        }

        this.cdr.markForCheck()
    }

    // ===== file =====
    onFileChange(e: Event, field: 'image' | 'paymentInfoImage') {
        const file = (e.target as HTMLInputElement).files?.[0] ?? null
        this.form.get(field)?.setValue(file)

        this.setPreview(file, field)
    }

    // ===== build payload =====
    buildPayloadForSubmit() {
        const raw = this.form.getRawValue()

        const toNumber = (v: any): number => {
            const s = String(v ?? '').trim().replace(/\./g, '').replace(/[^\d]/g, '')
            const n = Number(s)
            return Number.isFinite(n) ? n : NaN
        }

        const toNonNegativeInt = (v: any): number => {
            const n = Number(v)
            if (!Number.isFinite(n)) return NaN
            return Math.max(0, Math.trunc(n))
        }

        const toPercent = (v: any): number => {
            const n = Number(v)
            return Number.isFinite(n) ? Math.trunc(n) : NaN
        }

        const defaultWeekdayPrices: Record<string, number> = {}
        for (let d = 1; d <= 7; d++) {
            defaultWeekdayPrices[String(d)] = toNumber((raw.defaultWeekdayPrices as any)?.[String(d)])
        }

        return {
            name: String(raw.name ?? '').trim(),
            address: String(raw.address ?? '').trim(),
            locationLink: String(raw.locationLink ?? '').trim(),
            hostUserCode: String(raw.hostUserCode ?? '').trim(),
            contactUserCode: String(raw.contactUserCode ?? '').trim(),

            capacity: Number(raw.capacity),
            checkInTime: String(raw.checkInTime ?? ''),
            checkOutTime: String(raw.checkOutTime ?? ''),
            minimumNights: toNonNegativeInt(raw.minimumNights),
            maximumNights: toNonNegativeInt(raw.maximumNights),
            parkingSlotCount: toNonNegativeInt(raw.parkingSlotCount),
            bedroomCount: toNonNegativeInt(raw.bedroomCount),
            bathroomCount: toNonNegativeInt(raw.bathroomCount),
            bedroomConfig: String(raw.bedroomConfig ?? '').trim(),

            hasSwimmingPool: Boolean(raw.hasSwimmingPool),
            hasKitchen: Boolean(raw.hasKitchen),
            hasKitchenUtensils: Boolean(raw.hasKitchenUtensils),
            hasDiningUtensils: Boolean(raw.hasDiningUtensils),
            allowsPets: Boolean(raw.allowsPets),
            hasWashingMachine: Boolean(raw.hasWashingMachine),
            note: String(raw.note ?? '').trim(),

            paymentType: String(raw.paymentType ?? '').toUpperCase(),
            paymentInfo: String(raw.paymentInfo ?? '').trim(),

            bookingDepositPercent: toPercent(raw.bookingDepositPercent),
            holdDepositPercent: toPercent(raw.holdDepositPercent),
            defaultCommissionPercent: toPercent(raw.defaultCommissionPercent),

            defaultWeekdayPrices,
            image: raw.image,
            paymentInfoImage: raw.paymentInfoImage ?? null,
        }
    }

    // ===== submit =====
    submit() {
        this.submitted = true

        if (this.form.invalid) {
            this.form.markAllAsTouched()
            this.err = 'Vui lòng kiểm tra lại các trường bắt buộc'
            this.cdr.markForCheck()
            return
        }

        const payload = this.buildPayloadForSubmit()

        this.loading = true
        this.err = ''
        this.cdr.markForCheck()

        this.service.addListing(payload as any)
            .pipe(
                finalize(() => {
                    this.loading = false
                    this.cdr.markForCheck()
                })
            )
            .subscribe({
                next: () => {
                    this.success = true
                    this.successMsg = 'Thêm nhà thành công'
                    this.form.disable()
                    this.cdr.markForCheck()
                },
                error: (e) => {
                    this.err = e?.error?.message || 'Thêm nhà thất bại'
                    this.cdr.markForCheck()
                },
            })
    }

    goListings() {
        this.router.navigate(['/admin/listings'])
    }
}