# SS-19 currency conversion

Stripe charges USD. JazzCash charges PKR. The cart is quoted in the catalog currency first, including coupons and tax. `payableForProvider` then converts that finished quote when the provider cannot charge the catalog currency. Product line prices stay in the catalog currency.

EasyPaisa is not part of this flow until its merchant guide is available. The same PKR rate would apply if it is enabled later.

## Fetching the rate

`FxRateService` in `apps/api/src/billing/fx-rate.service.ts` requests the public Frankfurter API. No API key is required.

```http
GET https://api.frankfurter.dev/v2/rate/usd/pkr
Accept: application/json
```

A successful v2 payload looks like this:

```json
{
  "date": "2026-12-15",
  "base": "USD",
  "quote": "PKR",
  "rate": 277.08
}
```

The service accepts the body only when `rate` is a positive number and `date` is present. `rate` is PKR rupees per 1 USD. `GET /features` returns that number as `usdToPkrRate`. A body without those fields, or a non-OK response, is a failed fetch. The API keeps the previous cache when it is still fresh, and otherwise serves the fallback rate below.

## Caching

| Setting     | Value                                          |
| ----------- | ---------------------------------------------- |
| Refresh     | Every 60 minutes, and once when the API starts |
| Maximum age | 24 hours from the time the rate was fetched    |
| Storage     | In memory on the API process                   |

A failed refresh does not delete a cache that is still inside the 24-hour window. A cached rate older than 24 hours is not used for a new quote or checkout.

## Environment

`USD_TO_PKR_RATE` in the repo-root `.env` is the fallback, in PKR per 1 USD. Example: `280`.

| Situation                                                                           | Rate used                |
| ----------------------------------------------------------------------------------- | ------------------------ |
| Frankfurter cache is younger than 24 hours                                          | Cached `rate`            |
| Cache is missing or older than 24 hours, and `USD_TO_PKR_RATE` is a positive number | That fallback            |
| Cache is missing or stale, and the fallback is missing or invalid                   | `usdToPkrRate` is `null` |

Development and test can boot without the fallback. Production requires a positive `USD_TO_PKR_RATE` when JazzCash or EasyPaisa is enabled, so a wallet checkout still has a rate if Frankfurter is down. An invalid fallback such as `0`, a negative number, or `abc` is rejected at startup. Stripe checkout does not read the rate.

## Checkout snapshot

Cart checkout converts with `FxRateService.current()` and passes that same quote into `BillingService.createCheckout`. The payment row stores it on `metadata`:

| Field                | Meaning                                      |
| -------------------- | -------------------------------------------- |
| `usdToPkrRate`       | PKR per 1 USD used for this payment          |
| `usdToPkrRateSource` | `frankfurter` or `fallback`                  |
| `usdToPkrRateAsOf`   | Frankfurter date, or `null` for the fallback |

Later refreshes do not change that payment. Stripe payments do not store a rate. A PKR cart charged through JazzCash does not look up or store a rate. The browser cannot supply the rate.

If a USD cart has no fresh cache and no fallback, JazzCash checkout is rejected with `USD_TO_PKR_RATE must be a positive number` and no payment row is created. The cart shows “USD to PKR rate is unavailable. Wallet totals cannot be shown.” and disables Checkout. A cart that is already priced in PKR skips the rate and charges that amount.

## How to test

1. Set `PAYMENT_PROVIDERS` and `NEXT_PUBLIC_PAYMENT_PROVIDERS` to `stripe,jazzcash`.
2. Set `USD_TO_PKR_RATE=280` and restart the API.
3. Open `/cart`, add a USD product, and leave the provider on Stripe. Totals stay in USD.
4. Switch to JazzCash. Line prices stay in USD. Subtotal, discount, tax, and total are the catalog minor units multiplied by the current rate, each rounded on its own.
5. `GET http://localhost:3001/features` includes `usdToPkrRate`. After a successful Frankfurter response that value is the live `rate`, not `280`. A new JazzCash payment stores `usdToPkrRateSource: "frankfurter"` and `usdToPkrRateAsOf` set to the response `date`.
6. The `280` fallback is used only when the cache is missing or older than 24 hours. To see the unavailable-rate error, block Frankfurter, remove `USD_TO_PKR_RATE`, and restart. The cart shows the error and does not show a PKR total.

Unit coverage lives in `apps/api/src/billing/fx-rate.service.spec.ts`. It checks a cached v2 Frankfurter rate, a failed refresh that keeps a fresh cache, a stale cache that falls back to `280`, a body with no `rate`, and a null result when both sources are missing.
