import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  currencyAllowed,
  payableForProvider,
  type AddCartItemPayload,
  type CartCheckoutPayload,
  type CartDto,
  type CartItemDto,
  type PayableQuote,
  type PaymentProviderId,
} from '@starter/shared';
import { BillingService } from '../billing/billing.service';
import { FxRateService } from '../billing/fx-rate.service';
import { PrismaService } from '../prisma/prisma.service';
import { quoteCart, type QuoteCoupon } from './cart-quote';

type StockLine = { productKey: string; quantity: number };

@Injectable()
export class CartService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly fxRate: FxRateService,
  ) {}

  async getCart(userId?: string, sessionId?: string): Promise<CartDto> {
    const cart = await this.findOrCreateCart(userId, sessionId);
    return this.toDto(cart.id);
  }

  async addItem(
    payload: AddCartItemPayload,
    userId?: string,
    sessionId?: string,
  ): Promise<CartDto> {
    await this.billing.releaseExpiredReservations();
    const product = await this.prisma.product.findUnique({
      where: { key: payload.productKey },
    });
    if (!product) {
      throw new BadRequestException(`Unknown product: ${payload.productKey}`);
    }
    const quantity = Math.max(1, Math.trunc(payload.quantity ?? 1));
    const cart = await this.findOrCreateCart(userId, sessionId);
    const existing = await this.prisma.cartItem.findUnique({
      where: {
        cartId_productKey: {
          cartId: cart.id,
          productKey: product.key,
        },
      },
    });
    const nextQty = (existing?.quantity ?? 0) + quantity;
    if (nextQty > product.stock) {
      throw new BadRequestException(`Insufficient stock for ${product.name}`);
    }

    await this.prisma.cartItem.upsert({
      where: {
        cartId_productKey: {
          cartId: cart.id,
          productKey: product.key,
        },
      },
      create: {
        cartId: cart.id,
        productKey: product.key,
        quantity,
        unitAmount: product.unitAmount,
        currency: product.currency,
      },
      update: {
        quantity: { increment: quantity },
        unitAmount: product.unitAmount,
        currency: product.currency,
      },
    });

    return this.toDto(cart.id);
  }

  async updateItem(
    itemId: string,
    quantity: number,
    userId?: string,
    sessionId?: string,
  ): Promise<CartDto> {
    await this.billing.releaseExpiredReservations();
    const cart = await this.findOrCreateCart(userId, sessionId);
    const item = await this.prisma.cartItem.findFirst({
      where: { id: itemId, cartId: cart.id },
    });
    if (!item) {
      throw new NotFoundException('Cart item not found');
    }

    const nextQty = Math.trunc(quantity);
    if (nextQty <= 0) {
      await this.prisma.cartItem.delete({ where: { id: itemId } });
    } else {
      const product = await this.prisma.product.findUnique({
        where: { key: item.productKey },
      });
      if (!product) {
        throw new BadRequestException(`Unknown product: ${item.productKey}`);
      }
      if (nextQty > product.stock) {
        throw new BadRequestException(`Insufficient stock for ${product.name}`);
      }
      await this.prisma.cartItem.update({
        where: { id: itemId },
        data: { quantity: nextQty },
      });
    }

    return this.toDto(cart.id);
  }

  async removeItem(
    itemId: string,
    userId?: string,
    sessionId?: string,
  ): Promise<CartDto> {
    const cart = await this.findOrCreateCart(userId, sessionId);
    await this.prisma.cartItem.deleteMany({
      where: { id: itemId, cartId: cart.id },
    });
    return this.toDto(cart.id);
  }

  async applyCoupon(
    code: string,
    userId?: string,
    sessionId?: string,
  ): Promise<CartDto> {
    const normalized = code.trim().toUpperCase();
    if (!normalized) {
      throw new BadRequestException('Coupon is invalid');
    }

    const cart = await this.findOrCreateCart(userId, sessionId);
    const [coupon, items] = await Promise.all([
      this.prisma.coupon.findUnique({ where: { code: normalized } }),
      this.prisma.cartItem.findMany({ where: { cartId: cart.id } }),
    ]);
    if (!coupon) {
      throw new BadRequestException('Coupon is invalid');
    }

    const quote = this.quoteLines(items, normalized, {
      type: coupon.type,
      amount: coupon.amount,
      currency: coupon.currency,
      minSpend: coupon.minSpend,
      active: coupon.active,
      expiresAt: coupon.expiresAt,
    });
    if (quote.couponError) {
      throw new BadRequestException(quote.couponError);
    }

    await this.prisma.cart.update({
      where: { id: cart.id },
      data: { couponCode: normalized },
    });
    return this.toDto(cart.id);
  }

  async removeCoupon(userId?: string, sessionId?: string): Promise<CartDto> {
    const cart = await this.findOrCreateCart(userId, sessionId);
    await this.prisma.cart.update({
      where: { id: cart.id },
      data: { couponCode: null },
    });
    return this.toDto(cart.id);
  }

  async checkout(
    payload: CartCheckoutPayload,
    userId?: string,
    sessionId?: string,
  ) {
    await this.billing.releaseExpiredReservations();
    const cart = await this.findOrCreateCart(userId, sessionId);
    const lines = await this.prisma.cartItem.findMany({
      where: { cartId: cart.id },
    });
    if (!lines.length) {
      throw new BadRequestException('Cart is empty');
    }

    await this.toDto(cart.id);
    await this.billing.releasePendingForCart(cart.id);

    const reserved = await this.prisma.$transaction(async (tx) => {
      const current = await tx.cartItem.findMany({
        where: { cartId: cart.id },
      });
      if (!current.length) {
        throw new BadRequestException('Cart is empty');
      }
      for (const item of current) {
        const result = await tx.product.updateMany({
          where: {
            key: item.productKey,
            stock: { gte: item.quantity },
          },
          data: { stock: { decrement: item.quantity } },
        });
        if (result.count !== 1) {
          const product = await tx.product.findUnique({
            where: { key: item.productKey },
          });
          throw new BadRequestException(
            product
              ? `Insufficient stock for ${product.name}`
              : `Unknown product: ${item.productKey}`,
          );
        }
      }
      return current;
    });

    try {
      const dto = await this.toDto(cart.id);
      const quote = {
        subtotal: dto.subtotal,
        discount: dto.discount,
        tax: dto.tax,
        totalAmount: dto.totalAmount,
        currency: dto.currency,
      };
      const fx = currencyAllowed(payload.provider, quote.currency)
        ? null
        : this.fxRate.current();
      const payable = this.payableQuote(
        quote,
        payload.provider,
        fx?.rate ?? null,
      );
      const checkout = {
        provider: payload.provider,
        amount: payable.totalAmount,
        currency: payable.currency,
        description: dto.items
          .map((i) => `${i.name} x${i.quantity}`)
          .join(', '),
        userId,
        reservation: {
          cartId: cart.id,
          lines: reserved.map((item) => ({
            productKey: item.productKey,
            quantity: item.quantity,
          })),
        },
      };
      return fx
        ? await this.billing.createCheckout(checkout, { fx })
        : await this.billing.createCheckout(checkout);
    } catch (error) {
      await this.restoreStock(reserved);
      throw error;
    }
  }

  async cancelCheckout(
    paymentId: string,
    userId?: string,
    sessionId?: string,
  ): Promise<CartDto> {
    const cart = await this.findOrCreateCart(userId, sessionId);
    await this.billing.cancelCheckout(paymentId, cart.id);
    return this.toDto(cart.id);
  }

  private async restoreStock(lines: StockLine[]) {
    for (const item of lines) {
      await this.prisma.product.updateMany({
        where: { key: item.productKey },
        data: { stock: { increment: item.quantity } },
      });
    }
  }

  private async findOrCreateCart(userId?: string, sessionId?: string) {
    if (!userId && !sessionId) {
      throw new BadRequestException('Authentication or x-session-id required');
    }

    if (userId) {
      const existing = await this.prisma.cart.findFirst({
        where: { userId },
        orderBy: { updatedAt: 'desc' },
      });
      if (existing) return existing;
      return this.prisma.cart.create({ data: { userId } });
    }

    const existing = await this.prisma.cart.findFirst({
      where: { sessionId: sessionId! },
      orderBy: { updatedAt: 'desc' },
    });
    if (existing) return existing;
    return this.prisma.cart.create({ data: { sessionId: sessionId! } });
  }

  private async toDto(cartId: string): Promise<CartDto> {
    const cart = await this.prisma.cart.findUnique({
      where: { id: cartId },
      include: {
        items: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
    if (!cart) {
      throw new NotFoundException('Cart not found');
    }

    const products = await this.prisma.product.findMany({
      where: { key: { in: cart.items.map((item) => item.productKey) } },
    });
    const names = new Map(
      products.map((product) => [product.key, product.name]),
    );

    const orderedItems = [...cart.items].sort((a, b) => {
      const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      if (aTime !== bTime) return aTime - bTime;
      return a.id.localeCompare(b.id);
    });

    const items: CartItemDto[] = orderedItems.map((item) => ({
      id: item.id,
      productKey: item.productKey,
      name: names.get(item.productKey) ?? item.productKey,
      quantity: item.quantity,
      unitAmount: item.unitAmount,
      currency: item.currency,
      lineTotal: item.unitAmount * item.quantity,
    }));

    const couponCode = cart.couponCode ?? null;
    const coupon = couponCode
      ? await this.prisma.coupon.findUnique({ where: { code: couponCode } })
      : null;
    const quote = this.quoteLines(
      items,
      couponCode,
      coupon
        ? {
            type: coupon.type,
            amount: coupon.amount,
            currency: coupon.currency,
            minSpend: coupon.minSpend,
            active: coupon.active,
            expiresAt: coupon.expiresAt,
          }
        : null,
    );

    return {
      id: cart.id,
      items,
      subtotal: quote.subtotal,
      discount: quote.discount,
      tax: quote.tax,
      totalAmount: quote.totalAmount,
      currency: quote.currency,
      couponCode,
      couponError: quote.couponError,
    };
  }

  private payableQuote(
    quote: PayableQuote,
    provider: PaymentProviderId,
    rate: number | null,
  ): PayableQuote {
    try {
      return payableForProvider(quote, provider, rate);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Currency is not allowed',
      );
    }
  }

  private quoteLines(
    lines: Array<{ unitAmount: number; quantity: number; currency: string }>,
    couponCode: string | null,
    coupon: QuoteCoupon | null,
  ) {
    try {
      return quoteCart({ lines, couponCode, coupon });
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Cart has mixed currencies',
      );
    }
  }
}
