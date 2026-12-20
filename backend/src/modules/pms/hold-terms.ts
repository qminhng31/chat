export function holdTerms(hold: Record<string, any>) {
  const quote = hold.quote || hold;
  return { checkIn: quote.checkIn, checkOut: quote.checkOut, guestCount: hold.guestCount ?? quote.guestCount,
    totalPrice: quote.totalPrice, depositAmount: quote.depositAmount };
}

/** Financial and stay terms must still match the customer's accepted hold. */
export function matchesApprovedHold(approved: Record<string, any>, current: Record<string, any>): boolean {
  const before = holdTerms(approved), after = holdTerms(current);
  return typeof before.checkIn === 'string' && typeof before.checkOut === 'string' &&
    Number.isSafeInteger(before.totalPrice) && Number.isSafeInteger(before.depositAmount) &&
    before.checkIn === after.checkIn && before.checkOut === after.checkOut &&
    before.totalPrice === after.totalPrice && before.depositAmount === after.depositAmount &&
    (before.guestCount === undefined || before.guestCount === after.guestCount);
}
