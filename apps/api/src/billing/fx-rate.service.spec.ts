import { ConfigService } from '@nestjs/config';
import {
  FX_MAX_AGE_MS,
  FRANKFURTER_USD_PKR_URL,
  FxRateService,
} from './fx-rate.service';

function configReturning(rate: string | undefined) {
  return {
    get: jest.fn((key: string) =>
      key === 'USD_TO_PKR_RATE' ? rate : undefined,
    ),
  } as unknown as ConfigService;
}

function jsonResponse(body: unknown, ok = true, status = ok ? 200 : 404) {
  return {
    ok,
    status,
    json: async () => body,
  } as Response;
}

describe('FxRateService', () => {
  it('caches a Frankfurter USD to PKR rate', async () => {
    const service = new FxRateService(configReturning('280'));
    const fetcher = jest.fn(async (url: string) => {
      expect(url).toBe(FRANKFURTER_USD_PKR_URL);
      return jsonResponse({
        date: '2026-12-15',
        base: 'USD',
        quote: 'PKR',
        rate: 277.08,
      });
    });

    await service.refresh(fetcher as unknown as typeof fetch, 1_000);

    expect(service.current(1_000)).toEqual({
      rate: 277.08,
      source: 'frankfurter',
      asOf: '2026-12-15',
      fetchedAt: new Date(1_000).toISOString(),
    });
  });

  it('keeps a fresh cache when the next fetch fails', async () => {
    const service = new FxRateService(configReturning('280'));
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          date: '2026-12-15',
          base: 'USD',
          quote: 'PKR',
          rate: 277.08,
        }),
      )
      .mockRejectedValueOnce(new Error('network down'));

    await service.refresh(fetcher as unknown as typeof fetch, 1_000);
    await service.refresh(fetcher as unknown as typeof fetch, 2_000);

    expect(service.current(2_000)?.rate).toBe(277.08);
    expect(service.current(2_000)?.source).toBe('frankfurter');
  });

  it('uses the env fallback when the cached rate is stale', async () => {
    const service = new FxRateService(configReturning('280'));
    await service.refresh(
      jest.fn(async () =>
        jsonResponse({ date: '2026-12-14', rate: 277.08 }),
      ) as unknown as typeof fetch,
      1_000,
    );

    const quote = service.current(1_000 + FX_MAX_AGE_MS + 1);

    expect(quote).toMatchObject({ rate: 280, source: 'fallback', asOf: null });
  });

  it('does not cache a response that omits the rate', async () => {
    const service = new FxRateService(configReturning('280'));
    await service.refresh(
      jest.fn(async () =>
        jsonResponse({ date: '2026-12-15', base: 'USD', quote: 'PKR' }),
      ) as unknown as typeof fetch,
      1_000,
    );

    expect(service.current(1_000)).toMatchObject({
      rate: 280,
      source: 'fallback',
    });
  });

  it('returns null when Frankfurter and the fallback are both unavailable', () => {
    const service = new FxRateService(configReturning(undefined));
    expect(service.current()).toBeNull();
  });
});
