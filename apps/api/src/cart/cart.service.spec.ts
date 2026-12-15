import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { BillingService } from '../billing/billing.service';
import { FxRateService } from '../billing/fx-rate.service';
import { PrismaService } from '../prisma/prisma.service';
import { CartService } from './cart.service';

const starter = {
  id: 'prod1',
  key: 'starter_plan',
  name: 'Starter Plan',
  unitAmount: 2900,
  currency: 'usd',
  stock: 10,
};

describe('CartService', () => {
  let service: CartService;
  const prisma = {
    product: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      updateMany: jest.fn(),
    },
    cart: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    coupon: {
      findUnique: jest.fn(),
    },
    cartItem: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    $transaction: jest.fn(),
    $queryRaw: jest.fn(),
  };
  const billing = {
    createCheckout: jest.fn(),
    releaseExpiredReservations: jest.fn(),
    releasePendingForCart: jest.fn(),
    cancelCheckout: jest.fn(),
  };
  const config = { get: jest.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CartService,
        { provide: PrismaService, useValue: prisma },
        { provide: BillingService, useValue: billing },
        { provide: ConfigService, useValue: config },
        FxRateService,
      ],
    }).compile();

    service = module.get(CartService);
    jest.clearAllMocks();
    config.get.mockReset();
    prisma.$transaction.mockImplementation(
      async (fn: (tx: typeof prisma) => Promise<void>) => fn(prisma),
    );
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.product.findMany.mockResolvedValue([]);
    prisma.cart.findFirst.mockResolvedValue({ id: 'cart1' });
  });

  function mockReadableCart(
    items: Array<{
      id: string;
      productKey: string;
      quantity: number;
      unitAmount: number;
      currency: string;
    }>,
  ) {
    prisma.cart.findUnique.mockResolvedValue({
      id: 'cart1',
      couponCode: null,
      items,
    });
    prisma.product.findMany.mockResolvedValue(
      items.map((item) => ({
        key: item.productKey,
        name: starter.name,
      })),
    );
  }

  it('rejects an unknown product key', async () => {
    prisma.product.findUnique.mockResolvedValue(null);

    await expect(
      service.addItem({ productKey: 'missing' }, undefined, 'sess'),
    ).rejects.toThrow('Unknown product: missing');
  });

  it('rejects an add when the line would exceed stock', async () => {
    prisma.product.findUnique.mockResolvedValue(starter);
    prisma.cartItem.findUnique.mockResolvedValue({ quantity: 10 });

    await expect(
      service.addItem({ productKey: 'starter_plan' }, undefined, 'sess'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.addItem({ productKey: 'starter_plan' }, undefined, 'sess'),
    ).rejects.toThrow('Insufficient stock for Starter Plan');
    expect(prisma.cartItem.upsert).not.toHaveBeenCalled();
  });

  it('snapshots the database unit amount when stock allows the add', async () => {
    prisma.product.findUnique.mockResolvedValue(starter);
    prisma.cartItem.findUnique.mockResolvedValue(null);
    prisma.cartItem.upsert.mockResolvedValue({});
    mockReadableCart([
      {
        id: 'item1',
        productKey: 'starter_plan',
        quantity: 1,
        unitAmount: 2900,
        currency: 'usd',
      },
    ]);

    const cart = await service.addItem(
      { productKey: 'starter_plan' },
      undefined,
      'sess',
    );

    expect(prisma.cartItem.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          productKey: 'starter_plan',
          quantity: 1,
          unitAmount: 2900,
          currency: 'usd',
        }),
      }),
    );
    expect(cart.items[0]?.unitAmount).toBe(2900);
  });

  it('rejects a quantity above stock', async () => {
    prisma.cartItem.findFirst.mockResolvedValue({
      id: 'item1',
      cartId: 'cart1',
      productKey: 'starter_plan',
      quantity: 1,
    });
    prisma.product.findUnique.mockResolvedValue({ ...starter, stock: 2 });

    await expect(
      service.updateItem('item1', 5, undefined, 'sess'),
    ).rejects.toThrow('Insufficient stock for Starter Plan');
    expect(prisma.cartItem.update).not.toHaveBeenCalled();
    expect(prisma.cartItem.delete).not.toHaveBeenCalled();
  });

  it('rejects invalid quantities before any database call', async () => {
    const invalid = ['abc', -3, 0, 1.5, null, Number.NaN] as const;

    for (const quantity of invalid) {
      await expect(
        service.addItem(
          { productKey: 'starter_plan', quantity: quantity as never },
          undefined,
          'sess',
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.addItem(
          { productKey: 'starter_plan', quantity: quantity as never },
          undefined,
          'sess',
        ),
      ).rejects.toThrow('quantity must be a positive integer');
      await expect(
        service.updateItem('item1', quantity, undefined, 'sess'),
      ).rejects.toThrow('quantity must be a positive integer');
    }

    await expect(
      service.updateItem('item1', undefined, undefined, 'sess'),
    ).rejects.toThrow('quantity is required');

    expect(billing.releaseExpiredReservations).not.toHaveBeenCalled();
    expect(prisma.product.findUnique).not.toHaveBeenCalled();
    expect(prisma.cart.findFirst).not.toHaveBeenCalled();
    expect(prisma.cartItem.findFirst).not.toHaveBeenCalled();
    expect(prisma.cartItem.update).not.toHaveBeenCalled();
    expect(prisma.cartItem.delete).not.toHaveBeenCalled();
  });

  it('defaults a missing add quantity to 1', async () => {
    prisma.product.findUnique.mockResolvedValue(starter);
    prisma.cartItem.findUnique.mockResolvedValue(null);
    prisma.cartItem.upsert.mockResolvedValue({});
    mockReadableCart([
      {
        id: 'item1',
        productKey: 'starter_plan',
        quantity: 1,
        unitAmount: 2900,
        currency: 'usd',
      },
    ]);

    await service.addItem({ productKey: 'starter_plan' }, undefined, 'sess');

    expect(prisma.cartItem.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ quantity: 1 }),
      }),
    );
  });

  it('accepts a valid quantity after rejecting one above stock', async () => {
    prisma.cartItem.findFirst.mockResolvedValue({
      id: 'item1',
      cartId: 'cart1',
      productKey: 'starter_plan',
      quantity: 10,
    });
    prisma.product.findUnique.mockResolvedValue({ ...starter, stock: 10 });

    await expect(
      service.updateItem('item1', 12, undefined, 'sess'),
    ).rejects.toThrow('Insufficient stock for Starter Plan');
    expect(prisma.cartItem.update).not.toHaveBeenCalled();

    mockReadableCart([
      {
        id: 'item1',
        productKey: 'starter_plan',
        quantity: 9,
        unitAmount: 2900,
        currency: 'usd',
      },
    ]);
    const cart = await service.updateItem('item1', 9, undefined, 'sess');

    expect(prisma.cartItem.update).toHaveBeenCalledWith({
      where: { id: 'item1' },
      data: { quantity: 9 },
    });
    expect(cart.items[0]?.quantity).toBe(9);
  });

  it('charges the locked cart snapshot when the cart changes concurrently', async () => {
    const stale = {
      id: 'item1',
      productKey: 'starter_plan',
      quantity: 9,
      unitAmount: 100,
      currency: 'usd',
    };
    const locked = [
      {
        id: 'item1',
        productKey: 'starter_plan',
        quantity: 2,
        unitAmount: 2900,
        currency: 'usd',
      },
      {
        id: 'item2',
        productKey: 'pro_plan',
        quantity: 1,
        unitAmount: 7900,
        currency: 'usd',
      },
    ];
    prisma.cartItem.findMany
      .mockResolvedValueOnce([stale])
      .mockResolvedValueOnce(locked);
    prisma.product.updateMany.mockResolvedValue({ count: 1 });
    prisma.product.findMany.mockResolvedValue([
      { key: 'starter_plan', name: 'Starter Plan' },
      { key: 'pro_plan', name: 'Pro Plan' },
    ]);
    prisma.cart.findUnique.mockResolvedValue({
      id: 'cart1',
      items: [
        {
          id: 'item2',
          productKey: 'pro_plan',
          quantity: 4,
          unitAmount: 100,
          currency: 'usd',
        },
      ],
    });
    billing.createCheckout.mockResolvedValue({
      checkoutUrl: 'https://checkout.stripe.com/c/pay_test',
    });

    await service.checkout({ provider: 'stripe' }, undefined, 'sess');

    expect(prisma.$queryRaw).toHaveBeenCalled();
    expect(prisma.product.updateMany).toHaveBeenNthCalledWith(1, {
      where: { key: 'starter_plan', stock: { gte: 2 } },
      data: { stock: { decrement: 2 } },
    });
    expect(prisma.product.updateMany).toHaveBeenNthCalledWith(2, {
      where: { key: 'pro_plan', stock: { gte: 1 } },
      data: { stock: { decrement: 1 } },
    });
    expect(billing.createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 15070,
        currency: 'usd',
        description: 'Starter Plan x2, Pro Plan x1',
        reservation: {
          cartId: 'cart1',
          lines: [
            { productKey: 'starter_plan', quantity: 2 },
            { productKey: 'pro_plan', quantity: 1 },
          ],
        },
      }),
    );
    expect(prisma.cart.findUnique).toHaveBeenCalledWith({
      where: { id: 'cart1' },
      select: { couponCode: true },
    });
  });

  it('removes a line even when its quantity exceeds stock', async () => {
    prisma.cartItem.deleteMany.mockResolvedValue({ count: 1 });
    mockReadableCart([
      {
        id: 'pro',
        productKey: 'pro_plan',
        quantity: 2,
        unitAmount: 7900,
        currency: 'usd',
      },
    ]);

    const cart = await service.removeItem('item1', undefined, 'sess');

    expect(prisma.product.findUnique).not.toHaveBeenCalled();
    expect(prisma.cartItem.deleteMany).toHaveBeenCalledWith({
      where: { id: 'item1', cartId: 'cart1' },
    });
    expect(cart.items.map((item) => item.id)).toEqual(['pro']);
    expect(cart.totalAmount).toBe(17380);
  });

  it('does not start checkout when stock cannot be reserved', async () => {
    prisma.cartItem.findMany.mockResolvedValue([
      {
        id: 'item1',
        productKey: 'starter_plan',
        quantity: 3,
        unitAmount: 2900,
        currency: 'usd',
      },
    ]);
    prisma.product.updateMany.mockResolvedValue({ count: 0 });
    prisma.product.findUnique.mockResolvedValue(starter);
    mockReadableCart([
      {
        id: 'item1',
        productKey: 'starter_plan',
        quantity: 3,
        unitAmount: 2900,
        currency: 'usd',
      },
    ]);

    await expect(
      service.checkout({ provider: 'stripe' }, undefined, 'sess'),
    ).rejects.toThrow('Insufficient stock for Starter Plan');
    expect(billing.releasePendingForCart).toHaveBeenCalledWith('cart1');
    expect(billing.createCheckout).not.toHaveBeenCalled();
  });

  it('restores stock when billing fails after the decrement', async () => {
    const line = {
      id: 'item1',
      productKey: 'starter_plan',
      quantity: 3,
      unitAmount: 2900,
      currency: 'usd',
    };
    prisma.cartItem.findMany.mockResolvedValue([line]);
    prisma.product.updateMany.mockResolvedValue({ count: 1 });
    mockReadableCart([line]);
    billing.createCheckout.mockRejectedValue(new Error('stripe down'));

    await expect(
      service.checkout({ provider: 'stripe' }, undefined, 'sess'),
    ).rejects.toThrow('stripe down');
    expect(prisma.product.updateMany).toHaveBeenNthCalledWith(1, {
      where: { key: 'starter_plan', stock: { gte: 3 } },
      data: { stock: { decrement: 3 } },
    });
    expect(prisma.product.updateMany).toHaveBeenNthCalledWith(2, {
      where: { key: 'starter_plan' },
      data: { stock: { increment: 3 } },
    });
    expect(billing.releasePendingForCart).toHaveBeenCalledWith('cart1');
    expect(billing.createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 9570,
        currency: 'usd',
        reservation: {
          cartId: 'cart1',
          lines: [{ productKey: 'starter_plan', quantity: 3 }],
        },
      }),
    );
  });

  it('charges the discounted total when a percent coupon is applied', async () => {
    const line = {
      id: 'item1',
      productKey: 'starter_plan',
      quantity: 1,
      unitAmount: 2900,
      currency: 'usd',
    };
    prisma.cartItem.findMany.mockResolvedValue([line]);
    prisma.product.updateMany.mockResolvedValue({ count: 1 });
    prisma.cart.findUnique.mockResolvedValue({
      id: 'cart1',
      couponCode: 'SAVE10',
      items: [line],
    });
    prisma.product.findMany.mockResolvedValue([
      { key: 'starter_plan', name: 'Starter Plan' },
    ]);
    prisma.coupon.findUnique.mockResolvedValue({
      code: 'SAVE10',
      type: 'PERCENT',
      amount: 10,
      currency: null,
      minSpend: 0,
      active: true,
      expiresAt: null,
    });
    billing.createCheckout.mockResolvedValue({
      checkoutUrl: 'https://checkout.stripe.com/c/pay_test',
    });

    await service.checkout({ provider: 'stripe' }, undefined, 'sess');

    expect(billing.createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 2871,
        currency: 'usd',
        reservation: {
          cartId: 'cart1',
          lines: [{ productKey: 'starter_plan', quantity: 1 }],
        },
      }),
    );
  });

  it('charges the original USD total for Stripe', async () => {
    const line = {
      id: 'item1',
      productKey: 'starter_plan',
      quantity: 1,
      unitAmount: 2900,
      currency: 'usd',
    };
    prisma.cartItem.findMany.mockResolvedValue([line]);
    prisma.product.updateMany.mockResolvedValue({ count: 1 });
    mockReadableCart([line]);
    billing.createCheckout.mockResolvedValue({
      checkoutUrl: 'https://checkout.stripe.com/c/pay_test',
    });

    await service.checkout({ provider: 'stripe' }, undefined, 'sess');

    expect(billing.createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'stripe',
        amount: 3190,
        currency: 'usd',
      }),
    );
    expect(config.get).not.toHaveBeenCalled();
  });

  it('converts a USD cart to PKR for JazzCash', async () => {
    const line = {
      id: 'item1',
      productKey: 'starter_plan',
      quantity: 1,
      unitAmount: 2900,
      currency: 'usd',
    };
    prisma.cartItem.findMany.mockResolvedValue([line]);
    prisma.product.updateMany.mockResolvedValue({ count: 1 });
    mockReadableCart([line]);
    config.get.mockImplementation((key: string) =>
      key === 'USD_TO_PKR_RATE' ? '280' : undefined,
    );
    billing.createCheckout.mockResolvedValue({
      checkoutUrl: 'http://localhost:3001/billing/redirect/pay_1',
    });

    await service.checkout({ provider: 'jazzcash' }, undefined, 'sess');

    expect(billing.createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'jazzcash',
        amount: 893200,
        currency: 'pkr',
      }),
      {
        fx: expect.objectContaining({ rate: 280, source: 'fallback' }),
      },
    );
  });

  it('charges a PKR cart on JazzCash without an FX rate', async () => {
    const line = {
      id: 'item1',
      productKey: 'starter_plan',
      quantity: 1,
      unitAmount: 50000,
      currency: 'pkr',
    };
    prisma.cartItem.findMany.mockResolvedValue([line]);
    prisma.product.updateMany.mockResolvedValue({ count: 1 });
    mockReadableCart([line]);
    billing.createCheckout.mockResolvedValue({
      checkoutUrl: 'http://localhost:3001/billing/redirect/pay_1',
    });

    await service.checkout({ provider: 'jazzcash' }, undefined, 'sess');

    expect(billing.createCheckout).toHaveBeenCalledTimes(1);
    expect(billing.createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'jazzcash',
        amount: 55000,
        currency: 'pkr',
      }),
    );
    expect(config.get).not.toHaveBeenCalled();
  });

  it('rejects a USD JazzCash checkout when the FX rate is missing', async () => {
    const line = {
      id: 'item1',
      productKey: 'starter_plan',
      quantity: 1,
      unitAmount: 2900,
      currency: 'usd',
    };
    prisma.cartItem.findMany.mockResolvedValue([line]);
    prisma.product.updateMany.mockResolvedValue({ count: 1 });
    mockReadableCart([line]);

    await expect(
      service.checkout({ provider: 'jazzcash' }, undefined, 'sess'),
    ).rejects.toThrow('USD_TO_PKR_RATE must be a positive number');
    expect(billing.createCheckout).not.toHaveBeenCalled();
    expect(prisma.product.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { stock: { increment: 1 } },
      }),
    );
  });

  it('rejects a PKR cart on Stripe before billing', async () => {
    const line = {
      id: 'item1',
      productKey: 'starter_plan',
      quantity: 1,
      unitAmount: 50000,
      currency: 'pkr',
    };
    prisma.cartItem.findMany.mockResolvedValue([line]);
    prisma.product.updateMany.mockResolvedValue({ count: 1 });
    mockReadableCart([line]);

    await expect(
      service.checkout({ provider: 'stripe' }, undefined, 'sess'),
    ).rejects.toThrow('Currency pkr is not allowed for stripe');
    expect(billing.createCheckout).not.toHaveBeenCalled();
  });

  it('applies a fixed USD coupon before converting to PKR', async () => {
    const line = {
      id: 'item1',
      productKey: 'starter_plan',
      quantity: 1,
      unitAmount: 2900,
      currency: 'usd',
    };
    prisma.cartItem.findMany.mockResolvedValue([line]);
    prisma.product.updateMany.mockResolvedValue({ count: 1 });
    prisma.cart.findUnique.mockResolvedValue({
      id: 'cart1',
      couponCode: 'TAKE500',
      items: [line],
    });
    prisma.product.findMany.mockResolvedValue([
      { key: 'starter_plan', name: 'Starter Plan' },
    ]);
    prisma.coupon.findUnique.mockResolvedValue({
      code: 'TAKE500',
      type: 'FIXED',
      amount: 500,
      currency: 'usd',
      minSpend: 2000,
      active: true,
      expiresAt: null,
    });
    config.get.mockImplementation((key: string) =>
      key === 'USD_TO_PKR_RATE' ? '280' : undefined,
    );
    billing.createCheckout.mockResolvedValue({
      checkoutUrl: 'http://localhost:3001/billing/redirect/pay_1',
    });

    await service.checkout({ provider: 'jazzcash' }, undefined, 'sess');

    expect(billing.createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'jazzcash',
        amount: 739200,
        currency: 'pkr',
      }),
      {
        fx: expect.objectContaining({ rate: 280, source: 'fallback' }),
      },
    );
  });

  it('stores a valid coupon and clears it on remove', async () => {
    prisma.cartItem.findMany.mockResolvedValue([
      {
        id: 'item1',
        productKey: 'starter_plan',
        quantity: 1,
        unitAmount: 2900,
        currency: 'usd',
      },
    ]);
    prisma.coupon.findUnique.mockResolvedValue({
      code: 'SAVE10',
      type: 'PERCENT',
      amount: 10,
      currency: null,
      minSpend: 0,
      active: true,
      expiresAt: null,
    });
    prisma.cart.update.mockResolvedValue({});
    prisma.cart.findUnique.mockResolvedValue({
      id: 'cart1',
      couponCode: 'SAVE10',
      items: [
        {
          id: 'item1',
          productKey: 'starter_plan',
          quantity: 1,
          unitAmount: 2900,
          currency: 'usd',
        },
      ],
    });
    prisma.product.findMany.mockResolvedValue([
      { key: 'starter_plan', name: 'Starter Plan' },
    ]);

    const applied = await service.applyCoupon('save10', undefined, 'sess');

    expect(prisma.cart.update).toHaveBeenCalledWith({
      where: { id: 'cart1' },
      data: { couponCode: 'SAVE10' },
    });
    expect(applied.discount).toBe(290);
    expect(applied.totalAmount).toBe(2871);

    prisma.cart.findUnique.mockResolvedValue({
      id: 'cart1',
      couponCode: null,
      items: [
        {
          id: 'item1',
          productKey: 'starter_plan',
          quantity: 1,
          unitAmount: 2900,
          currency: 'usd',
        },
      ],
    });
    const cleared = await service.removeCoupon(undefined, 'sess');

    expect(prisma.cart.update).toHaveBeenCalledWith({
      where: { id: 'cart1' },
      data: { couponCode: null },
    });
    expect(cleared.couponCode).toBeNull();
    expect(cleared.discount).toBe(0);
    expect(cleared.tax).toBe(290);
  });

  it('rejects an unknown coupon before saving it', async () => {
    prisma.coupon.findUnique.mockResolvedValue(null);
    prisma.cartItem.findMany.mockResolvedValue([]);

    await expect(
      service.applyCoupon('nope', undefined, 'sess'),
    ).rejects.toThrow('Coupon is invalid');
    expect(prisma.cart.update).not.toHaveBeenCalled();
  });

  it('releases the current cart when checkout is cancelled', async () => {
    billing.cancelCheckout.mockResolvedValue(true);
    mockReadableCart([]);

    await service.cancelCheckout('pay1', undefined, 'sess');

    expect(billing.cancelCheckout).toHaveBeenCalledWith('pay1', 'cart1');
  });

  it('returns cart lines in the order they were added', async () => {
    prisma.cart.findUnique.mockResolvedValue({
      id: 'cart1',
      items: [
        {
          id: 'newer',
          productKey: 'pro_plan',
          quantity: 2,
          unitAmount: 7900,
          currency: 'usd',
          createdAt: new Date('2026-12-14T12:00:00Z'),
        },
        {
          id: 'older',
          productKey: 'starter_plan',
          quantity: 1,
          unitAmount: 2900,
          currency: 'usd',
          createdAt: new Date('2026-12-14T11:00:00Z'),
        },
      ],
    });
    prisma.product.findMany.mockResolvedValue([
      { key: 'pro_plan', name: 'Pro Plan' },
      { key: 'starter_plan', name: 'Starter Plan' },
    ]);

    const cart = await service.getCart(undefined, 'sess');

    expect(cart.items.map((item) => item.productKey)).toEqual([
      'starter_plan',
      'pro_plan',
    ]);
    expect(prisma.cart.findUnique).toHaveBeenCalledWith({
      where: { id: 'cart1' },
      include: {
        items: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
  });
});
