import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DEMO_PRODUCTS,
  type AddCartItemPayload,
  type CartCheckoutPayload,
  type CartDto,
  type CartItemDto,
} from '@starter/shared';
import { BillingService } from '../billing/billing.service';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class CartService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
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
    const product = DEMO_PRODUCTS.find((p) => p.key === payload.productKey);
    if (!product) {
      throw new BadRequestException(`Unknown product: ${payload.productKey}`);
    }
    const quantity = Math.max(1, Math.trunc(payload.quantity ?? 1));
    const cart = await this.findOrCreateCart(userId, sessionId);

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

  async checkout(
    payload: CartCheckoutPayload,
    userId?: string,
    sessionId?: string,
  ) {
    const dto = await this.getCart(userId, sessionId);
    if (!dto.items.length) {
      throw new BadRequestException('Cart is empty');
    }

    const description = dto.items
      .map((i) => `${i.name} x${i.quantity}`)
      .join(', ');

    return this.billing.createCheckout({
      provider: payload.provider,
      amount: dto.totalAmount,
      currency: dto.currency,
      description,
      userId,
    });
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
      include: { items: true },
    });
    if (!cart) {
      throw new NotFoundException('Cart not found');
    }

    const items: CartItemDto[] = cart.items.map((item) => {
      const product = DEMO_PRODUCTS.find((p) => p.key === item.productKey);
      return {
        id: item.id,
        productKey: item.productKey,
        name: product?.name ?? item.productKey,
        quantity: item.quantity,
        unitAmount: item.unitAmount,
        currency: item.currency,
        lineTotal: item.unitAmount * item.quantity,
      };
    });

    const currency = items[0]?.currency ?? 'usd';
    const totalAmount = items.reduce((sum, i) => sum + i.lineTotal, 0);

    return {
      id: cart.id,
      items,
      totalAmount,
      currency,
    };
  }
}
