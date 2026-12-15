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
import { quoteCart, type CartQuote, type QuoteCoupon } from './cart-quote';

type StockLine = { productKey: string; quantity: number };

/** Missing add quantity defaults to 1. Every other non-positive-integer is rejected. */
export function parseCartQuantity(
  quantity: unknown,
  required: boolean,
): number {
  if (quantity === undefined) {
    if (!required) return 1;
    throw new BadRequestException('quantity is required');
  }
  if (
    typeof quantity !== 'number' ||
    !Number.isInteger(quantity) ||
    quantity < 1
  ) {
    throw new BadRequestException('quantity must be a positive integer');
  }
  return quantity;
}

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
    const quantity = parseCartQuantity(payload?.quantity, false);
    await this.billing.releaseExpiredReservations();
    const product = await this.prisma.product.findUnique({
      where: { key: payload.productKey },
    });
    if (!product) {
      throw new BadRequestException(`Unknown product: ${payload.productKey}`);
    }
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
    quantity: unknown,
    userId?: string,
    sessionId?: string,
  ): Promise<CartDto> {
    const nextQty = parseCartQuantity(quantity, true);
    await this.billing.releaseExpiredReservations();
    const cart = await this.findOrCreateCart(userId, sessionId);
    const item = await this.prisma.cartItem.findFirst({
      where: { id: itemId, cartId: cart.id },
    });
    if (!item) {
      throw new NotFoundException('Cart item not found');
    }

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
    const preview = await this.prisma.cartItem.findMany({
      where: { cartId: cart.id },
      select: { id: true },
    });
    if (!preview.length) {
      throw new BadRequestException('Cart is empty');
    }

    const stored = await this.prisma.cart.findUnique({
      where: { id: cart.id },
      select: { couponCode: true },
    });
    const couponCode = stored?.couponCode ?? null;
    const coupon = couponCode
      ? await this.prisma.coupon.findUnique({ where: { code: couponCode } })
      : null;
    const quoteCoupon = coupon ? this.toQuoteCoupon(coupon) : null;

    await this.billing.releasePendingForCart(cart.id);

    const snapshot = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM "CartItem" WHERE "cartId" = ${cart.id} FOR UPDATE
      `;
      const current = await tx.cartItem.findMany({
        where: { cartId: cart.id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      if (!current.length) {
        throw new BadRequestException('Cart is empty');
      }

      const products = await tx.product.findMany({
        where: { key: { in: current.map((item) => item.productKey) } },
      });
      const names = new Map(
        products.map((product) => [product.key, product.name]),
      );

      for (const item of current) {
        const result = await tx.product.updateMany({
          where: {
            key: item.productKey,
            stock: { gte: item.quantity },
          },
          data: { stock: { decrement: item.quantity } },
        });
        if (result.count !== 1) {
          const known = names.get(item.productKey);
          const product =
            known === undefined
              ? await tx.product.findUnique({
                  where: { key: item.productKey },
                })
              : null;
          const name = known ?? product?.name;
          throw new BadRequestException(
            name
              ? `Insufficient stock for ${name}`
              : `Unknown product: ${item.productKey}`,
          );
        }
      }

      const quote = this.quoteLines(current, couponCode, quoteCoupon);
      return this.priceSnapshot(current, names, quote);
    });

    try {
      const quote = {
        subtotal: snapshot.subtotal,
        discount: snapshot.discount,
        tax: snapshot.tax,
        totalAmount: snapshot.totalAmount,
        currency: snapshot.currency,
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
        description: snapshot.items
          .map((item) => `${item.name} x${item.quantity}`)
          .join(', '),
        userId,
        reservation: {
          cartId: cart.id,
          lines: snapshot.items.map((item) => ({
            productKey: item.productKey,
            quantity: item.quantity,
          })),
        },
      };
      return fx
        ? await this.billing.createCheckout(checkout, { fx })
        : await this.billing.createCheckout(checkout);
    } catch (error) {
      await this.restoreStock(snapshot.items);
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

    const couponCode = cart.couponCode ?? null;
    const coupon = couponCode
      ? await this.prisma.coupon.findUnique({ where: { code: couponCode } })
      : null;
    const quote = this.quoteLines(
      orderedItems,
      couponCode,
      coupon ? this.toQuoteCoupon(coupon) : null,
    );
    const priced = this.priceSnapshot(orderedItems, names, quote);

    return {
      id: cart.id,
      couponCode,
      ...priced,
    };
  }

  /** Products, quantities, and quoted totals for one locked set of cart lines. */
  private priceSnapshot(
    lines: Array<{
      id: string;
      productKey: string;
      quantity: number;
      unitAmount: number;
      currency: string;
    }>,
    names: Map<string, string>,
    quote: CartQuote,
  ): Omit<CartDto, 'id' | 'couponCode'> {
    const items: CartItemDto[] = lines.map((item) => ({
      id: item.id,
      productKey: item.productKey,
      name: names.get(item.productKey) ?? item.productKey,
      quantity: item.quantity,
      unitAmount: item.unitAmount,
      currency: item.currency,
      lineTotal: item.unitAmount * item.quantity,
    }));

    return {
      items,
      subtotal: quote.subtotal,
      discount: quote.discount,
      tax: quote.tax,
      totalAmount: quote.totalAmount,
      currency: quote.currency,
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

  private toQuoteCoupon(coupon: {
    type: QuoteCoupon['type'];
    amount: number;
    currency: string | null;
    minSpend: number;
    active: boolean;
    expiresAt: Date | null;
  }): QuoteCoupon {
    return {
      type: coupon.type,
      amount: coupon.amount,
      currency: coupon.currency,
      minSpend: coupon.minSpend,
      active: coupon.active,
      expiresAt: coupon.expiresAt,
    };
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
