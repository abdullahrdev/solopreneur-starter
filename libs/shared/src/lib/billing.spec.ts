import {
  currencyAllowed,
  parseUsdToPkrRate,
  payableForProvider,
  PROVIDER_CURRENCIES,
  type PayableQuote,
} from './billing';

describe('provider currency allowlist', () => {
  it('allows usd for stripe and pkr for Pakistan wallets', () => {
    expect(PROVIDER_CURRENCIES).toEqual({
      stripe: ['usd'],
      jazzcash: ['pkr'],
      easypaisa: ['pkr'],
    });
    expect(currencyAllowed('stripe', 'USD')).toBe(true);
    expect(currencyAllowed('stripe', 'pkr')).toBe(false);
    expect(currencyAllowed('jazzcash', 'pkr')).toBe(true);
    expect(currencyAllowed('jazzcash', 'usd')).toBe(false);
    expect(currencyAllowed('easypaisa', 'PKR')).toBe(true);
    expect(currencyAllowed('easypaisa', 'usd')).toBe(false);
  });
});

describe('parseUsdToPkrRate', () => {
  it('accepts a positive decimal rate', () => {
    expect(parseUsdToPkrRate('280')).toBe(280);
    expect(parseUsdToPkrRate('280.5')).toBe(280.5);
    expect(parseUsdToPkrRate(280)).toBe(280);
  });

  it('rejects empty, non-positive, and non-numeric values', () => {
    expect(parseUsdToPkrRate('')).toBeNull();
    expect(parseUsdToPkrRate('   ')).toBeNull();
    expect(parseUsdToPkrRate(0)).toBeNull();
    expect(parseUsdToPkrRate('0')).toBeNull();
    expect(parseUsdToPkrRate(-1)).toBeNull();
    expect(parseUsdToPkrRate('-1')).toBeNull();
    expect(parseUsdToPkrRate('abc')).toBeNull();
    expect(parseUsdToPkrRate(undefined)).toBeNull();
  });
});

describe('payableForProvider', () => {
  const usdQuote: PayableQuote = {
    subtotal: 2900,
    discount: 290,
    tax: 261,
    totalAmount: 2871,
    currency: 'usd',
  };

  it('converts a 10% coupon and 10% tax at an integer rate', () => {
    const subtotal = 2900;
    const discount = Math.round((subtotal * 10) / 100);
    const tax = Math.round(((subtotal - discount) * 10) / 100);
    const quote: PayableQuote = {
      subtotal,
      discount,
      tax,
      totalAmount: subtotal - discount + tax,
      currency: 'usd',
    };

    const payable = payableForProvider(quote, 'jazzcash', 280);

    expect(payable).toEqual({
      subtotal: 2900 * 280,
      discount: 290 * 280,
      tax: 261 * 280,
      totalAmount: 2900 * 280 - 290 * 280 + 261 * 280,
      currency: 'pkr',
    });
    expect(payable.totalAmount).toBe(
      payable.subtotal - payable.discount + payable.tax,
    );
  });

  it('keeps total equal to converted subtotal - discount + tax for a fractional rate', () => {
    const payable = payableForProvider(
      { subtotal: 2, discount: 1, tax: 0, totalAmount: 1, currency: 'usd' },
      'easypaisa',
      280.5,
    );

    expect(payable.subtotal).toBe(561);
    expect(payable.discount).toBe(281);
    expect(payable.tax).toBe(0);
    expect(payable.totalAmount).toBe(280);
    expect(payable.totalAmount).toBe(
      payable.subtotal - payable.discount + payable.tax,
    );
    expect(payable.totalAmount).not.toBe(Math.round(1 * 280.5));
    expect(payable.currency).toBe('pkr');
  });

  it('returns an already-pkr quote unchanged', () => {
    const quote: PayableQuote = {
      subtotal: 50000,
      discount: 0,
      tax: 5000,
      totalAmount: 55000,
      currency: 'pkr',
    };
    expect(payableForProvider(quote, 'jazzcash', null)).toEqual(quote);
    expect(payableForProvider(quote, 'easypaisa', null)).toEqual(quote);
  });

  it('leaves a usd stripe quote unchanged without a rate', () => {
    expect(payableForProvider(usdQuote, 'stripe', null)).toEqual(usdQuote);
  });

  it('rejects a currency the provider cannot charge', () => {
    expect(() =>
      payableForProvider({ ...usdQuote, currency: 'pkr' }, 'stripe', null),
    ).toThrow(/not allowed for stripe/);
  });

  it('rejects wallet conversion without a positive rate', () => {
    expect(() => payableForProvider(usdQuote, 'jazzcash', null)).toThrow(
      /USD_TO_PKR_RATE must be a positive number/,
    );
    expect(() => payableForProvider(usdQuote, 'easypaisa', 0)).toThrow(
      /USD_TO_PKR_RATE must be a positive number/,
    );
  });
});
