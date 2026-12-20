const dateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric',
});
const timeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function parseDate(value: unknown): Date | undefined {
  if (typeof value !== 'string') return undefined;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : undefined;
}

export function formatChatDate(value: unknown): string {
  const date = parseDate(value);
  return date ? dateFormat.format(date) : 'cần kiểm tra với nhân viên';
}

export function formatChatDateTime(value: unknown): string {
  const date = parseDate(value);
  return date ? `${dateFormat.format(date)} ${timeFormat.format(date)}` : 'cần kiểm tra với nhân viên';
}
