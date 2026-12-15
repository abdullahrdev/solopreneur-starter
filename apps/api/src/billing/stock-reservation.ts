export const CHECKOUT_HOLD_MS = 30 * 60 * 1000;

/** JazzCash `pp_TxnExpiryDateTime` is about one hour after the transaction starts. */
export const JAZZCASH_HOLD_MS = 60 * 60 * 1000;

export function holdDurationMs(provider: string): number {
  if (provider === 'jazzcash') return JAZZCASH_HOLD_MS;
  return CHECKOUT_HOLD_MS;
}

export interface ReservedLine {
  productKey: string;
  quantity: number;
}

export interface ReservationMetadata {
  cartId: string;
  lines: ReservedLine[];
}

export function checkoutExpiresAt(nowMs = Date.now()): number {
  return Math.floor(nowMs / 1000) + CHECKOUT_HOLD_MS / 1000;
}

export function readReservation(metadata: unknown): ReservationMetadata | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return null;
  }
  const record = metadata as Record<string, unknown>;
  if (typeof record.cartId !== 'string' || !Array.isArray(record.lines)) {
    return null;
  }

  const lines: ReservedLine[] = [];
  for (const line of record.lines) {
    if (!line || typeof line !== 'object' || Array.isArray(line)) continue;
    const row = line as Record<string, unknown>;
    if (
      typeof row.productKey !== 'string' ||
      typeof row.quantity !== 'number'
    ) {
      continue;
    }
    const quantity = Math.trunc(row.quantity);
    if (quantity <= 0) continue;
    lines.push({ productKey: row.productKey, quantity });
  }

  if (!lines.length) return null;
  return { cartId: record.cartId, lines };
}
