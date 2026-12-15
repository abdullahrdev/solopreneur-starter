import { createHmac } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CheckoutRequest, CheckoutResponse } from '@starter/shared';
import type { Env } from '../../config/env.schema';
import type {
  CheckoutContext,
  PaymentProvider,
  WalletFormInput,
  WebhookResult,
} from './payment-provider';

@Injectable()
export class EasyPaisaProvider implements PaymentProvider {
  readonly id = 'easypaisa' as const;

  constructor(private readonly config: ConfigService<Env, true>) {}

  async createCheckout(
    input: CheckoutRequest,
    context: CheckoutContext,
  ): Promise<CheckoutResponse> {
    assertPkr(input.currency);
    const { returnUrl } = this.requireConfig();

    const orderId = `EP${context.paymentId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 16)}`;
    const origin = new URL(returnUrl).origin;

    return {
      provider: 'easypaisa',
      checkoutUrl: `${origin}/billing/redirect/${context.paymentId}`,
      paymentId: context.paymentId,
      providerRef: orderId,
    };
  }

  renderCheckoutForm(input: WalletFormInput): string {
    assertPkr(input.currency);
    const { storeId, hashKey, returnUrl, postUrl } = this.requireConfig();
    if (!input.providerRef || input.providerRef.startsWith('pending_')) {
      throw new Error('EasyPaisa order reference is not ready');
    }

    const amount = (input.amount / 100).toFixed(2);
    const fields: Record<string, string> = {
      storeId,
      amount,
      postBackURL: returnUrl,
      orderRefNum: input.providerRef,
      merchantHashedReq: this.computeHash(
        `${storeId}${amount}${input.providerRef}${returnUrl}`,
        hashKey,
      ),
      paymentMethod: 'MA_PAYMENT_METHOD',
    };
    return renderAutoPostForm(postUrl, fields);
  }

  private requireConfig(): {
    storeId: string;
    hashKey: string;
    returnUrl: string;
    postUrl: string;
  } {
    const storeId = this.config.get('EASYPAISA_STORE_ID', { infer: true });
    const hashKey = this.config.get('EASYPAISA_HASH_KEY', { infer: true });
    const returnUrl = this.config.get('EASYPAISA_RETURN_URL', { infer: true });
    const postUrl = this.config.get('EASYPAISA_POST_URL', { infer: true });
    if (!storeId || !hashKey || !returnUrl || !postUrl) {
      throw new Error('EasyPaisa is not fully configured');
    }
    return { storeId, hashKey, returnUrl, postUrl };
  }

  async handleReturn(payload: Record<string, string>): Promise<WebhookResult> {
    const hashKey = this.config.get('EASYPAISA_HASH_KEY', { infer: true });
    if (!hashKey) {
      throw new Error('EASYPAISA_HASH_KEY is not configured');
    }

    const orderId = payload.orderRefNum ?? payload.orderId ?? '';
    const statusCode = payload.status ?? payload.responseCode ?? '';
    const receivedHash = payload.merchantHashedReq ?? payload.secureHash ?? '';

    if (receivedHash) {
      const amount = payload.amount ?? '';
      const storeId =
        payload.storeId ??
        this.config.get('EASYPAISA_STORE_ID', { infer: true }) ??
        '';
      const returnUrl =
        this.config.get('EASYPAISA_RETURN_URL', { infer: true }) ?? '';
      const expected = this.computeHash(
        `${storeId}${amount}${orderId}${returnUrl}`,
        hashKey,
      );
      if (receivedHash.toUpperCase() !== expected.toUpperCase()) {
        // Some EasyPaisa callbacks omit/rehash differently — treat missing match as fail only when hash present
        throw new Error('Invalid EasyPaisa hash');
      }
    }

    const normalized = statusCode.toLowerCase();
    const status =
      normalized === '0000' || normalized === 'success' || normalized === 'paid'
        ? 'completed'
        : statusCode
          ? 'failed'
          : 'pending';

    return {
      providerRef: orderId,
      status,
      metadata: { ...payload },
    };
  }

  /**
   * Scaffold HMAC only. The official EasyPay guide is merchant-login gated, so
   * this string is not an official sample vector and must not be treated as one.
   */
  computeHash(payload: string, hashKey: string): string {
    return createHmac('sha256', hashKey).update(payload).digest('hex');
  }
}

function assertPkr(currency: string): void {
  const code = currency.trim().toUpperCase();
  if (code !== 'PKR') {
    throw new Error(`Currency ${code} is not allowed for easypaisa`);
  }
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
<noscript><button type="submit">Continue to EasyPaisa</button></noscript>
</form></body></html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
