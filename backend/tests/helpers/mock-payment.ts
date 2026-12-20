import { randomUUID } from 'node:crypto';

export const mockQrImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9e0AAAAASUVORK5CYII=';

export function mockPayment(overrides: Record<string, any> = {}) {
  const payment = { id: randomUUID(), provider: 'MOCK', status: 'PENDING', purpose: 'DEPOSIT', amount: 1000000,
    currency: 'VND', holdId: '456' as string | null, reservationId: null as string | null, ...overrides };
  return { ...payment, qr: overrides.qr !== undefined ? overrides.qr : {
    code: `HOSTAMI:MOCK:${payment.id}:VND:${payment.amount}`, imageUrl: mockQrImage,
  } };
}
