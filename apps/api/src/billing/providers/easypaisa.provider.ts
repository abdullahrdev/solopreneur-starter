import { createHmac } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CheckoutRequest, CheckoutResponse } from '@starter/shared';
import type { Env } from '../../config/env.schema';
import type {
  CheckoutContext,
  PaymentProvider,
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
    const storeId = this.config.get('EASYPAISA_STORE_ID', { infer: true });
    const hashKey = this.config.get('EASYPAISA_HASH_KEY', { infer: true });
    const returnUrl = this.config.get('EASYPAISA_RETURN_URL', { infer: true });
    const postUrl =
      this.config.get('EASYPAISA_POST_URL', { infer: true }) ??
      'https://easypay.easypaisa.com.pk/easypay/Index.jsf';

    if (!storeId || !hashKey || !returnUrl) {
      throw new Error('EasyPaisa is not fully configured');
    }

    const orderId = `EP${context.paymentId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 16)}`;
    const amount = (input.amount / 100).toFixed(2);
    const merchantHashedReq = this.computeHash(
      `${storeId}${amount}${orderId}${returnUrl}`,
      hashKey,
    );

    const fields: Record<string, string> = {
      storeId,
      amount,
      postBackURL: returnUrl,
      orderRefNum: orderId,
      merchantHashedReq,
      paymentMethod: 'MA_PAYMENT_METHOD',
    };

    const checkoutUrl = this.buildAutoPostUrl(postUrl, fields);

    return {
      provider: 'easypaisa',
      checkoutUrl,
      paymentId: context.paymentId,
      providerRef: orderId,
    };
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

  computeHash(payload: string, hashKey: string): string {
    return createHmac('sha256', hashKey).update(payload).digest('hex');
  }

  private buildAutoPostUrl(
    postUrl: string,
    fields: Record<string, string>,
  ): string {
    const inputs = Object.entries(fields)
      .map(
        ([name, value]) =>
          `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}" />`,
      )
      .join('');
    const html = `<!DOCTYPE html><html><body onload="document.forms[0].submit()">
<form method="POST" action="${escapeHtml(postUrl)}">${inputs}
<noscript><button type="submit">Continue to EasyPaisa</button></noscript>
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
