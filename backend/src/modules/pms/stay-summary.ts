import { formatChatDate } from '../../lib/chat-date';

/** A stay excludes the night of checkout; date-only PMS values are UTC. */
export function staySummary(checkIn?: string, checkOut?: string): string {
  const nights = checkIn && checkOut ? (Date.parse(checkOut) - Date.parse(checkIn)) / 86400000 : NaN;
  const duration = Number.isInteger(nights) && nights > 0 ? `${nights} đêm` : 'các đêm lưu trú';
  const times = [checkIn && `nhận nhà ${formatChatDate(checkIn)}`, checkOut && `trả nhà ${formatChatDate(checkOut)}`].filter(Boolean).join(', ');
  return duration + (times ? ` (${times})` : '');
}

/** Only the booker's name and phone belong in a customer-facing booking summary. */
export function bookerContact(booking: Record<string, any>, fallback?: Record<string, any> | null): {name?:string;phone?:string} {
  const contact:{name?:string;phone?:string}={};
  for(const key of ['name','phone'] as const){
    const value=[booking.guest,booking.quote?.guest,fallback]
      .map(source=>source?.[key]).find(value=>typeof value==='string'&&value.trim());
    if(typeof value==='string')contact[key]=value.trim();
  }
  return contact;
}

export function bookerSummary(booking: Record<string, any>, fallback?: Record<string, any> | null): string {
  const contact=bookerContact(booking,fallback);
  return `Người đặt: ${contact.name||'Chưa có thông tin'}.\nSố điện thoại: ${contact.phone||'Chưa có thông tin'}.`;
}

export function bookingSummary(booking: Record<string, any>, receivedAmount?: number, booker?: Record<string, any> | null): string {
  const money = (value: number) => new Intl.NumberFormat('vi-VN').format(value) + 'đ';
  const introduction = receivedAmount !== undefined ? `Nhà đã nhận ${money(receivedAmount)} và xác nhận đặt phòng` :
    booking.status === 'UNPAID' ? booking.depositAmount === 0 ? 'Nhà đã ghi nhận đặt phòng không yêu cầu cọc' :
      'Nhà đã ghi nhận đặt phòng và đang chờ xác nhận thanh toán' : 'Nhà đã xác nhận đặt phòng';
  return [
    `${introduction}, ${staySummary(booking.checkIn, booking.checkOut)} ạ.`,
    bookerSummary(booking,booker),
    typeof booking.guestCount === 'number' && `Số khách: ${booking.guestCount}.`,
    typeof booking.totalPrice === 'number' && `Tiền lưu trú: ${money(booking.totalPrice)}.`,
    booking.status === 'UNPAID' && typeof booking.depositAmount === 'number' && booking.depositAmount > 0 &&
      `Tiền cọc yêu cầu: ${money(booking.depositAmount)}.`,
    typeof booking.netPaidAmount === 'number' && `Đã nhận: ${money(booking.netPaidAmount)}.`,
    typeof booking.balanceDue === 'number' && `Còn lại: ${money(booking.balanceDue)}.`,
  ].filter(Boolean).join('\n');
}
