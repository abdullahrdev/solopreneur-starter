import { createHmac } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CheckoutRequest, CheckoutResponse } from '@starter/shared';
import type { Env } from '../../config/env.schema';
import { holdDurationMs } from '../stock-reservation';
import type {
  CheckoutContext,
  PaymentProvider,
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
    const postUrl =
      this.config.get('JAZZCASH_POST_URL', { infer: true }) ??
      'https://sandbox.jazzcash.com.pk/CustomerPortal/transactionmanagement/merchantform/';

    if (!merchantId || !password || !salt || !returnUrl) {
      throw new Error('JazzCash is not fully configured');
    }

    const txnRef = `JC${context.paymentId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 16)}`;
    const txnDateTime = formatJazzCashDate(new Date());
    const expiry = new Date(Date.now() + holdDurationMs('jazzcash'));
    const txnExpiry = formatJazzCashDate(expiry);
    const amountPaisa = String(input.amount);
    const billReference = context.paymentId;
    const description = (input.description ?? 'Payment').slice(0, 200);

    const fields: Record<string, string> = {
      pp_Version: '1.1',
      pp_TxnType: 'MWALLET',
      pp_Language: 'EN',
      pp_MerchantID: merchantId,
      pp_Password: password,
      pp_TxnRefNo: txnRef,
      pp_Amount: amountPaisa,
      pp_TxnCurrency: input.currency.toUpperCase() === 'PKR' ? 'PKR' : 'PKR',
      pp_TxnDateTime: txnDateTime,
      pp_BillReference: billReference,
      pp_Description: description,
      pp_TxnExpiryDateTime: txnExpiry,
      pp_ReturnURL: returnUrl,
      pp_SecureHash: '',
    };

    fields.pp_SecureHash = this.computeHash(fields, salt);

    const checkoutUrl = this.buildAutoPostUrl(postUrl, fields);

    return {
      provider: 'jazzcash',
      checkoutUrl,
      paymentId: context.paymentId,
      providerRef: txnRef,
    };
  }

  async handleReturn(payload: Record<string, string>): Promise<WebhookResult> {
    const salt = this.config.get('JAZZCASH_INTEGRITY_SALT', { infer: true });
    if (!salt) {
      throw new Error('JAZZCASH_INTEGRITY_SALT is not configured');
    }

    const receivedHash = payload.pp_SecureHash ?? '';
    const expected = this.computeHash(payload, salt);
    if (
      !receivedHash ||
      receivedHash.toUpperCase() !== expected.toUpperCase()
    ) {
      throw new Error('Invalid JazzCash secure hash');
    }

    const responseCode = payload.pp_ResponseCode ?? '';
    const status =
      responseCode === '000'
        ? 'completed'
        : responseCode
          ? 'failed'
          : 'pending';

    return {
      providerRef: payload.pp_TxnRefNo ?? '',
      status,
      metadata: {
        responseCode,
        responseMessage: payload.pp_ResponseMessage,
        billReference: payload.pp_BillReference,
      },
    };
  }

  /** JazzCash HMAC-SHA256 over sorted pp_* fields (excluding empty + hash itself). */
  computeHash(fields: Record<string, string>, salt: string): string {
    const sortedKeys = Object.keys(fields)
      .filter(
        (key) =>
          key !== 'pp_SecureHash' &&
          fields[key] !== undefined &&
          fields[key] !== '',
      )
      .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));

    const payload = sortedKeys.map((key) => fields[key]).join('&');
    return createHmac('sha256', salt)
      .update(`${salt}&${payload}`)
      .digest('hex');
  }

  private buildAutoPostUrl(
    postUrl: string,
    fields: Record<string, string>,
  ): string {
    // Data-URL HTML form that auto-posts to JazzCash (works for redirect UX in demos).
    const inputs = Object.entries(fields)
      .map(
        ([name, value]) =>
          `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}" />`,
      )
      .join('');
    const html = `<!DOCTYPE html><html><body onload="document.forms[0].submit()">
<form method="POST" action="${escapeHtml(postUrl)}">${inputs}
<noscript><button type="submit">Continue to JazzCash</button></noscript>
</form></body></html>`;
    return `data:text/html;base64,${Buffer.from(html, 'utf8').toString('base64')}`;
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
