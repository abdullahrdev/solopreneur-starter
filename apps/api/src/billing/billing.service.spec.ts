import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { BillingRegistry } from './billing.registry';
import { BillingService } from './billing.service';

const reservation = {
  cartId: 'cart1',
  lines: [{ productKey: 'pro_plan', quantity: 2 }],
};

describe('BillingService reservations', () => {
  let service: BillingService;
  const prisma = {
    payment: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      create: jest.fn(),
    },
    product: { updateMany: jest.fn() },
    $transaction: jest.fn(),
  };
  const expireCheckout = jest.fn();
  const handleWebhook = jest.fn();
  const registry = {
    has: jest.fn().mockReturnValue(true),
    get: jest.fn(),
  };

  const pendingPayment = {
    id: 'pay1',
    provider: 'stripe',
    providerRef: 'cs_test_1',
    status: 'pending',
    metadata: reservation,
    createdAt: new Date('2026-12-14T10:00:00.000Z'),
  };

  beforeEach(async () => {
    registry.get.mockReturnValue({ handleWebhook, expireCheckout });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BillingService,
        { provide: PrismaService, useValue: prisma },
        { provide: BillingRegistry, useValue: registry },
        { provide: ConfigService, useValue: { get: jest.fn() } },
      ],
    }).compile();

    service = module.get(BillingService);
    jest.clearAllMocks();
    registry.has.mockReturnValue(true);
    registry.get.mockReturnValue({ handleWebhook, expireCheckout });
    prisma.$transaction.mockImplementation(
      async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    );
    prisma.payment.findUnique.mockResolvedValue(pendingPayment);
    prisma.payment.updateMany.mockResolvedValue({ count: 1 });
    prisma.product.updateMany.mockResolvedValue({ count: 1 });
    expireCheckout.mockResolvedValue('expired');
  });

  it('restores reserved stock once when checkout expires', async () => {
    handleWebhook.mockResolvedValue({
      providerRef: 'cs_test_1',
      status: 'cancelled',
    });

    await service.handleStripeWebhook(Buffer.from('{}'), {});

    expect(prisma.payment.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay1', status: 'pending' },
      data: { status: 'cancelled' },
    });
    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: { key: 'pro_plan' },
      data: { stock: { increment: 2 } },
    });
  });

  it('does not restore stock when the same expiry is delivered again', async () => {
    handleWebhook.mockResolvedValue({
      providerRef: 'cs_test_1',
      status: 'cancelled',
    });
    prisma.payment.updateMany.mockResolvedValue({ count: 0 });

    await service.handleStripeWebhook(Buffer.from('{}'), {});

    expect(prisma.product.updateMany).not.toHaveBeenCalled();
  });

  it('keeps stock deducted when payment succeeds', async () => {
    handleWebhook.mockResolvedValue({
      providerRef: 'cs_test_1',
      status: 'completed',
      metadata: { paymentStatus: 'paid' },
    });

    await service.handleStripeWebhook(Buffer.from('{}'), {});

    expect(prisma.product.updateMany).not.toHaveBeenCalled();
    expect(prisma.payment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'pay1', status: 'pending' },
        data: expect.objectContaining({ status: 'completed' }),
      }),
    );
  });

  it('releases an expired pending hold on the next sweep', async () => {
    prisma.payment.findMany.mockResolvedValue([pendingPayment]);

    await service.releaseExpiredReservations(
      new Date('2026-12-14T10:31:00.000Z'),
    );

    expect(prisma.payment.findMany).toHaveBeenCalledWith({
      where: {
        status: 'pending',
        createdAt: { lt: new Date('2026-12-14T10:01:00.000Z') },
      },
    });
    expect(expireCheckout).toHaveBeenCalledWith('cs_test_1');
    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: { key: 'pro_plan' },
      data: { stock: { increment: 2 } },
    });
  });

  it('releases the previous cart hold before a new checkout can reserve it', async () => {
    prisma.payment.findMany.mockResolvedValue([pendingPayment]);

    await service.releasePendingForCart('cart1');

    expect(expireCheckout).toHaveBeenCalledWith('cs_test_1');
    expect(prisma.product.updateMany).toHaveBeenCalledTimes(1);
  });

  it('does not restore stock when the previous session was already paid', async () => {
    prisma.payment.findMany.mockResolvedValue([pendingPayment]);
    expireCheckout.mockResolvedValue('complete');

    await service.releasePendingForCart('cart1');

    expect(prisma.product.updateMany).not.toHaveBeenCalled();
    expect(prisma.payment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'completed' }),
      }),
    );
  });

  it('skips an in-flight checkout that does not have a Stripe session yet', async () => {
    prisma.payment.findMany.mockResolvedValue([
      { ...pendingPayment, providerRef: 'pending_abc' },
    ]);

    await service.releasePendingForCart('cart1');

    expect(expireCheckout).not.toHaveBeenCalled();
    expect(prisma.product.updateMany).not.toHaveBeenCalled();
  });

  it('restores stock after the hold window when Stripe will not expire the session', async () => {
    prisma.payment.findMany.mockResolvedValue([pendingPayment]);
    expireCheckout.mockResolvedValue('unpaid');

    await service.releaseExpiredReservations(
      new Date('2026-12-14T10:31:00.000Z'),
    );

    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: { key: 'pro_plan' },
      data: { stock: { increment: 2 } },
    });
  });

  it('restores stock after the hold window when Stripe cannot be reached', async () => {
    prisma.payment.findMany.mockResolvedValue([pendingPayment]);
    expireCheckout.mockResolvedValue('unknown');

    await service.releaseExpiredReservations(
      new Date('2026-12-14T10:31:00.000Z'),
    );

    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: { key: 'pro_plan' },
      data: { stock: { increment: 2 } },
    });
  });

  it('restores stock immediately when the customer cancels an unpaid checkout', async () => {
    expireCheckout.mockResolvedValue('unpaid');

    await expect(service.cancelCheckout('pay1', 'cart1')).resolves.toBe(true);

    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: { key: 'pro_plan' },
      data: { stock: { increment: 2 } },
    });
  });

  it('does not restore stock when a cancelled checkout was already paid', async () => {
    expireCheckout.mockResolvedValue('complete');

    await expect(service.cancelCheckout('pay1', 'cart1')).resolves.toBe(false);

    expect(prisma.product.updateMany).not.toHaveBeenCalled();
    expect(prisma.payment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'completed' }),
      }),
    );
  });

  it('does not restore the same cancelled checkout twice', async () => {
    expireCheckout.mockResolvedValue('unpaid');
    prisma.payment.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    await service.cancelCheckout('pay1', 'cart1');
    await service.cancelCheckout('pay1', 'cart1');

    expect(prisma.product.updateMany).toHaveBeenCalledTimes(1);
  });
});
