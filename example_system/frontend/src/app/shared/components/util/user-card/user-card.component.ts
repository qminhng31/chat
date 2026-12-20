import { CommonModule } from "@angular/common";
import { Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, inject } from "@angular/core";
import { UserProfile, UserService } from "../../../../services/users.service";
import { Observable, of } from "rxjs";
import { catchError, map, startWith } from "rxjs/operators";

type Vm = {
  loading: boolean;
  err: string;
  data: UserProfile | null;
};

@Component({
  selector: "app-user-card",
  standalone: true,
  imports: [CommonModule],
  templateUrl: "./user-card.component.html",
})
export class UserCardComponent implements OnChanges {
  private userService = inject(UserService);

  @Input() userCode?: string;
  @Input() user?: UserProfile;

  @Output() preview = new EventEmitter<string>()
  outputPreview(url: string | null) {
    if(!url) return
    this.preview.emit(url)
  }

  vm$: Observable<Vm> = of({
    loading: false,
    err: "",
    data: null,
  });

  ngOnChanges(_: SimpleChanges): void {
    if (this.user) {
      this.vm$ = of({ loading: false, err: "", data: this.user });
      return;
    }

    const code = String(this.userCode || "").trim();
    if (!code) {
      this.vm$ = of({ loading: false, err: "", data: null });
      return;
    }

    this.vm$ = this.userService.getByCode(code).pipe(
      map((u) => ({ loading: false, err: "", data: u })),
      startWith({ loading: true, err: "", data: null }),
      catchError((e) =>
        of({
          loading: false,
          err: e?.error?.message || "Không thể tải thông tin người dùng",
          data: null,
        })
      )
    );
  }
}