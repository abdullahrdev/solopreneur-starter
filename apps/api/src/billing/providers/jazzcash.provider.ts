import { createHmac, timingSafeEqual } from 'node:crypto';
import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CheckoutRequest, CheckoutResponse } from '@starter/shared';
import type { Env } from '../../config/env.schema';
import type {
  CheckoutContext,
  PaymentProvider,
  WalletFormInput,
  WebhookResult,
} from './payment-provider';

function formatJazzCashDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

@Injectable()
export class JazzCashProvider implements PaymentProvider {
  readonly id = 'jazzcash' as const;

  constructor(private readonly config: ConfigService<Env, true>) {}

  async createCheckout(
    input: CheckoutRequest,
    context: CheckoutContext,
  ): Promise<CheckoutResponse> {
    const merchantId = this.config.get('JAZZCASH_MERCHANT_ID', { infer: true });
    const password = this.config.get('JAZZCASH_PASSWORD', { infer: true });
    const salt = this.config.get('JAZZCASH_INTEGRITY_SALT', { infer: true });
    const returnUrl = this.config.get('JAZZCASH_RETURN_URL', { infer: true });

    if (!merchantId || !password || !salt || !returnUrl) {
      throw new Error('JazzCash is not fully configured');
    }
    assertPkr(input.currency);

    const txnRef = `JC${context.paymentId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 16)}`;
    const origin = new URL(returnUrl).origin;

    return {
      provider: 'jazzcash',
      checkoutUrl: `${origin}/billing/redirect/${context.paymentId}`,
      paymentId: context.paymentId,
      providerRef: txnRef,
    };
  }

  renderCheckoutForm(input: WalletFormInput): string {
    assertPkr(input.currency);
    const merchantId = this.config.get('JAZZCASH_MERCHANT_ID', { infer: true });
    const password = this.config.get('JAZZCASH_PASSWORD', { infer: true });
    const salt = this.config.get('JAZZCASH_INTEGRITY_SALT', { infer: true });
    const returnUrl = this.config.get('JAZZCASH_RETURN_URL', { infer: true });
    const postUrl =
      this.config.get('JAZZCASH_POST_URL', { infer: true }) ??
      'https://sandbox.jazzcash.com.pk/CustomerPortal/transactionmanagement/merchantform/';
    if (!merchantId || !password || !salt || !returnUrl) {
      throw new Error('JazzCash is not fully configured');
    }
    if (!input.providerRef || input.providerRef.startsWith('pending_')) {
      throw new Error('JazzCash transaction reference is not ready');
    }

    const fields = this.checkoutFields(
      {
        merchantId,
        password,
        txnRef: input.providerRef,
        amount: String(input.amount),
        billReference: input.paymentId
          .replace(/[^a-zA-Z0-9.]/g, '')
          .slice(0, 20),
        description: sanitizeDescription(input.description ?? 'Payment'),
        returnUrl,
      },
      salt,
    );
    return renderAutoPostForm(postUrl, fields);
  }

  async handleReturn(payload: Record<string, string>): Promise<WebhookResult> {
    const salt = this.config.get('JAZZCASH_INTEGRITY_SALT', { infer: true });
    if (!salt) {
      throw new Error('JAZZCASH_INTEGRITY_SALT is not configured');
    }

    const receivedHash = payload.pp_SecureHash ?? '';
    const expected = this.computeHash(payload, salt);
    assertSecureHash(receivedHash, expected);

    const providerRef = payload.pp_TxnRefNo ?? '';
    if (!providerRef) {
      throw new BadRequestException('Missing provider reference');
    }
    const amount = parseMinorAmount(payload.pp_Amount);
    const currency = (payload.pp_TxnCurrency ?? '').trim().toUpperCase();
    if (!currency) {
      throw new BadRequestException('Invalid JazzCash currency');
    }

    const responseCode = payload.pp_ResponseCode ?? '';
    return {
      providerRef,
      status: mapJazzCashStatus(responseCode),
      amount,
      currency,
      metadata: {
        responseCode,
        responseMessage: payload.pp_ResponseMessage,
        billReference: payload.pp_BillReference,
      },
    };
  }

  /**
   * HMAC-SHA256 from JazzCash Payment Gateway Integration Guide v4.2, section 14.2.
   * Populated `pp*` values are sorted by field name (ASCII), joined with `&`, and
   * the integrity salt is prepended. `pp_SecureHash` is excluded.
   * Sample message: `0F5DD14AE2&2995&MER123&A48cvE28`.
   */
  computeHash(fields: Record<string, string>, salt: string): string {
    const values = Object.keys(fields)
      .filter(
        (key) =>
          key.toLowerCase().startsWith('pp') &&
          key.toLowerCase() !== 'pp_securehash' &&
          fields[key] !== undefined &&
          fields[key] !== '',
      )
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((key) => fields[key]);
    const message = `${salt}&${values.join('&')}`;
    const utf8 = Buffer.from(message, 'utf8');
    const iso88591 = Buffer.from(utf8.toString('latin1'), 'latin1');
    return createHmac('sha256', Buffer.from(salt, 'utf8'))
      .update(iso88591)
      .digest('hex');
  }

  private checkoutFields(
    input: {
      merchantId: string;
      password: string;
      txnRef: string;
      amount: string;
      billReference: string;
      description: string;
      returnUrl: string;
    },
    salt: string,
  ): Record<string, string> {
    const txnDateTime = formatJazzCashDate(new Date());
    const expiry = new Date(Date.now() + 60 * 60 * 1000);
    const fields: Record<string, string> = {
      pp_Version: '1.1',
      pp_TxnType: 'MWALLET',
      pp_Language: 'EN',
      pp_MerchantID: input.merchantId,
      pp_Password: input.password,
      pp_TxnRefNo: input.txnRef,
      pp_Amount: input.amount,
      pp_TxnCurrency: 'PKR',
      pp_TxnDateTime: txnDateTime,
      pp_BillReference: input.billReference,
      pp_Description: input.description,
      pp_TxnExpiryDateTime: formatJazzCashDate(expiry),
      pp_ReturnURL: input.returnUrl,
    };
    fields.pp_SecureHash = this.computeHash(fields, salt);
    return fields;
  }
}

/**
 * Appendix I of the v4.2 guide.
 * 000 and 200 are success. 112, 410, and 412 are user cancel/abort.
 * 131 is a refund. 157, 210, and 124 are still in progress.
 */
function mapJazzCashStatus(
  responseCode: string,
): 'pending' | 'completed' | 'failed' | 'cancelled' | 'refunded' {
  if (responseCode === '000' || responseCode === '200') return 'completed';
  if (responseCode === '131') return 'refunded';
  if (
    responseCode === '112' ||
    responseCode === '410' ||
    responseCode === '412'
  ) {
    return 'cancelled';
  }
  if (
    responseCode === '' ||
    responseCode === '124' ||
    responseCode === '157' ||
    responseCode === '210'
  ) {
    return 'pending';
  }
  return 'failed';
}

function assertSecureHash(received: string, expected: string): void {
  const actualText = received.trim().toLowerCase();
  const expectedText = expected.trim().toLowerCase();
  if (!actualText || !expectedText) {
    throw new BadRequestException('Invalid JazzCash secure hash');
  }
  const actual = Buffer.from(actualText);
  const want = Buffer.from(expectedText);
  if (actual.length !== want.length || !timingSafeEqual(actual, want)) {
    throw new BadRequestException('Invalid JazzCash secure hash');
  }
}

function parseMinorAmount(value: string | undefined): number {
  if (!value || !/^\d+$/.test(value)) {
    throw new BadRequestException('Invalid JazzCash amount');
  }
  return Number(value);
}

function assertPkr(currency: string): void {
  const code = currency.trim().toUpperCase();
  if (code !== 'PKR') {
    throw new Error(`Currency ${code} is not allowed for jazzcash`);
  }
}

function sanitizeDescription(value: string): string {
  return value.replace(/[<>\\*=%/:'"{}|]/g, ' ').slice(0, 200);
}

function renderAutoPostForm(
  postUrl: string,
  fields: Record<string, string>,
): string {
  const inputs = Object.entries(fields)
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}" />`,
    )
    .join('');
  return `<!DOCTYPE html><html><body onload="document.forms[0].submit()">
<form method="POST" action="${escapeHtml(postUrl)}">${inputs}
<noscript><button type="submit">Continue to JazzCash</button></noscript>
</form></body></html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
