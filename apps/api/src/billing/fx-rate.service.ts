import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { parseUsdToPkrRate } from '@starter/shared';
import type { Env } from '../config/env.schema';

/** Frankfurter v2 USD/PKR rate. No API key. */
export const FRANKFURTER_USD_PKR_URL =
  'https://api.frankfurter.dev/v2/rate/usd/pkr';

/** How often a running API asks Frankfurter for a new rate. */
export const FX_REFRESH_MS = 60 * 60 * 1000;

/** A cached Frankfurter rate older than this is not used for new checkouts. */
export const FX_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const FETCH_TIMEOUT_MS = 8_000;

export interface UsdToPkrQuote {
  /** PKR rupees per 1 USD. */
  rate: number;
  source: 'frankfurter' | 'fallback';
  /** Frankfurter observation date, YYYY-MM-DD. Null for the env fallback. */
  asOf: string | null;
  fetchedAt: string;
}

interface CachedFrankfurterRate {
  rate: number;
  asOf: string;
  fetchedAt: number;
}

@Injectable()
export class FxRateService implements OnModuleInit, OnModuleDestroy {
  private cache: CachedFrankfurterRate | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly config: ConfigService<Env, true>) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    void this.refresh();
    this.timer = setInterval(() => {
      void this.refresh();
    }, FX_REFRESH_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Rate for a new quote or checkout.
   * A Frankfurter value is used only while it is younger than {@link FX_MAX_AGE_MS}.
   * Otherwise the configured `USD_TO_PKR_RATE` is used. Null when neither is usable.
   */
  current(now = Date.now()): UsdToPkrQuote | null {
    if (this.cache && now - this.cache.fetchedAt <= FX_MAX_AGE_MS) {
      return {
        rate: this.cache.rate,
        source: 'frankfurter',
        asOf: this.cache.asOf,
        fetchedAt: new Date(this.cache.fetchedAt).toISOString(),
      };
    }
    const fallback = parseUsdToPkrRate(
      this.config.get('USD_TO_PKR_RATE', { infer: true }),
    );
    if (fallback === null) return null;
    return {
      rate: fallback,
      source: 'fallback',
      asOf: null,
      fetchedAt: new Date(now).toISOString(),
    };
  }

  async refresh(
    fetcher: typeof fetch = globalThis.fetch,
    now = Date.now(),
  ): Promise<void> {
    try {
      const response = await fetcher(FRANKFURTER_USD_PKR_URL, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { accept: 'application/json' },
      });
      if (!response.ok) return;
      const body = (await response.json()) as {
        date?: unknown;
        rate?: unknown;
      };
      const rate = parseUsdToPkrRate(body.rate);
      const asOf = typeof body.date === 'string' ? body.date : '';
      if (rate === null || !asOf) return;
      this.cache = { rate, asOf, fetchedAt: now };
    } catch {
      // Keep the previous cache. current() falls back when that cache is stale.
    }
  }
}
