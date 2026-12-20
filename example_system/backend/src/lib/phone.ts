export function normalizeAndValidatePhoneVN(input: string): string {
  if (!input) {
    throw new Error("Vui lòng nhập thông tin");
  }

  const raw = input.trim().replace(/[^\d+]/g, "");

  let digits: string;

  /**
   * Các trường hợp input:
   *  - 0xxxxxxxxx
   *  - 84xxxxxxxxx
   *  - +84xxxxxxxxx
   *  - +840xxxxxxxxx
   *  - 840xxxxxxxxx
   */

  if (raw.startsWith("+84")) {
    digits = raw.slice(3);
  } else if (raw.startsWith("84")) {
    digits = raw.slice(2);
  } else if (raw.startsWith("0")) {
    digits = raw.slice(1);
  } else {
    throw new Error("Số điện thoại không hợp lệ");
  }

  // nếu sau 84 còn số 0 -> bỏ
  if (digits.startsWith("0")) {
    digits = digits.slice(1);
  }

  if (!/^\d{9,10}$/.test(digits)) {
    throw new Error(
      "Số điện thoại không hợp lệ"
    );
  }

  return `+84${digits}`;
}

export function toE164VN(phone: string): string {
  const p = phone.replace(/\s|-/g, "");
  if (p.startsWith("+84")) return p;
  if (p.startsWith("84")) return `+${p}`;
  if (p.startsWith("0")) return `+84${p.substring(1)}`;
  return `+84${p}`;
}