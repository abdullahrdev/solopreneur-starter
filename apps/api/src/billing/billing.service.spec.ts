import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { BillingRegistry } from './billing.registry';
import { BillingService, shopperCartPath } from './billing.service';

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
    cartItem: { deleteMany: jest.fn() },
    $transaction: jest.fn(),
  };
  const expireCheckout = jest.fn();
  const handleWebhook = jest.fn();
  const handleReturn = jest.fn();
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
    registry.get.mockReturnValue({
      handleWebhook,
      expireCheckout,
      handleReturn,
    });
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
    registry.get.mockReturnValue({
      handleWebhook,
      expireCheckout,
      handleReturn,
    });
    prisma.$transaction.mockImplementation(
      async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
    );
    prisma.payment.findUnique.mockResolvedValue(pendingPayment);
    prisma.payment.updateMany.mockResolvedValue({ count: 1 });
    prisma.product.updateMany.mockResolvedValue({ count: 1 });
    prisma.cartItem.deleteMany.mockResolvedValue({ count: 1 });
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
    expect(prisma.cartItem.deleteMany).not.toHaveBeenCalled();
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
    expect(prisma.cartItem.deleteMany).toHaveBeenCalledWith({
      where: { cartId: 'cart1' },
    });
  });

  it('does not clear the cart when the same success is delivered again', async () => {
    handleWebhook.mockResolvedValue({
      providerRef: 'cs_test_1',
      status: 'completed',
    });
    prisma.payment.updateMany.mockResolvedValue({ count: 0 });

    await service.handleStripeWebhook(Buffer.from('{}'), {});

    expect(prisma.cartItem.deleteMany).not.toHaveBeenCalled();
  });

  it('restores reserved stock once when a payment fails', async () => {
    handleWebhook.mockResolvedValue({
      providerRef: 'cs_test_1',
      status: 'failed',
    });

    await service.handleStripeWebhook(Buffer.from('{}'), {});

    expect(prisma.cartItem.deleteMany).not.toHaveBeenCalled();
    expect(prisma.payment.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay1', status: 'pending' },
      data: { status: 'failed' },
    });
    expect(prisma.product.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: { key: 'pro_plan' },
      data: { stock: { increment: 2 } },
    });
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

  it('restores stock once when JazzCash reports a failed payment', async () => {
    prisma.payment.findUnique.mockResolvedValue({
      ...pendingPayment,
      provider: 'jazzcash',
      providerRef: 'JC123',
    });
    handleReturn.mockResolvedValue({
      providerRef: 'JC123',
      status: 'failed',
      metadata: { responseCode: '199' },
    });
    prisma.payment.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    await service.handleProviderReturn('jazzcash', { pp_ResponseCode: '199' });
    await service.handleProviderReturn('jazzcash', { pp_ResponseCode: '199' });

    expect(prisma.payment.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay1', status: 'pending' },
      data: { status: 'failed' },
    });
    expect(prisma.product.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.cartItem.deleteMany).not.toHaveBeenCalled();
  });

  it('restores stock once when EasyPaisa reports a failed payment', async () => {
    prisma.payment.findUnique.mockResolvedValue({
      ...pendingPayment,
      provider: 'easypaisa',
      providerRef: 'EP123',
    });
    handleReturn.mockResolvedValue({
      providerRef: 'EP123',
      status: 'failed',
      metadata: { status: 'failed' },
    });
    prisma.payment.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    await service.handleProviderReturn('easypaisa', { status: 'failed' });
    await service.handleProviderReturn('easypaisa', { status: 'failed' });

    expect(prisma.product.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.payment.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay1', status: 'pending' },
      data: { status: 'failed' },
    });
  });

  it('keeps a JazzCash reservation until its 60 minute window ends', async () => {
    prisma.payment.findMany.mockResolvedValue([
      {
        ...pendingPayment,
        provider: 'jazzcash',
        providerRef: 'JC123',
        createdAt: new Date('2026-12-14T10:00:00.000Z'),
      },
    ]);

    await service.releaseExpiredReservations(
      new Date('2026-12-14T10:31:00.000Z'),
    );

    expect(prisma.product.updateMany).not.toHaveBeenCalled();
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
  });

  it('releases a JazzCash reservation after 60 minutes', async () => {
    prisma.payment.findMany.mockResolvedValue([
      {
        ...pendingPayment,
        provider: 'jazzcash',
        providerRef: 'JC123',
        createdAt: new Date('2026-12-14T10:00:00.000Z'),
      },
    ]);

    await service.releaseExpiredReservations(
      new Date('2026-12-14T11:01:00.000Z'),
    );

    expect(prisma.payment.findMany).toHaveBeenCalledWith({
      where: {
        status: 'pending',
        createdAt: { lt: new Date('2026-12-14T10:31:00.000Z') },
      },
    });
    expect(expireCheckout).not.toHaveBeenCalled();
    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: { key: 'pro_plan' },
      data: { stock: { increment: 2 } },
    });
  });

  it('releases an EasyPaisa reservation after the 30 minute window', async () => {
    prisma.payment.findMany.mockResolvedValue([
      {
        ...pendingPayment,
        provider: 'easypaisa',
        providerRef: 'EP123',
        createdAt: new Date('2026-12-14T10:00:00.000Z'),
      },
    ]);

    await service.releaseExpiredReservations(
      new Date('2026-12-14T10:31:00.000Z'),
    );

    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: { key: 'pro_plan' },
      data: { stock: { increment: 2 } },
    });
  });

  it('does not mark a late success paid after the reservation was released', async () => {
    prisma.payment.findUnique.mockResolvedValue({
      ...pendingPayment,
      provider: 'jazzcash',
      providerRef: 'JC123',
      status: 'cancelled',
    });
    handleReturn.mockResolvedValue({
      providerRef: 'JC123',
      status: 'completed',
      metadata: { responseCode: '000' },
    });

    await service.handleProviderReturn('jazzcash', { pp_ResponseCode: '000' });
    await service.handleProviderReturn('jazzcash', { pp_ResponseCode: '000' });

    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
    expect(prisma.payment.update).not.toHaveBeenCalled();
    expect(prisma.product.updateMany).not.toHaveBeenCalled();
    expect(prisma.cartItem.deleteMany).not.toHaveBeenCalled();
  });

  it.each([
    ['stripe', 'cs_test_1'],
    ['jazzcash', 'JC123'],
    ['easypaisa', 'EP123'],
  ])(
    'reads a completed %s payment without clearing the cart',
    async (provider, providerRef) => {
      prisma.payment.findUnique.mockResolvedValue({
        ...pendingPayment,
        provider,
        providerRef,
        status: 'completed',
      });

      await expect(service.getPayment('pay1')).resolves.toEqual({
        id: 'pay1',
        status: 'completed',
        provider,
      });
      await expect(
        service.findByProviderRef(
          provider as 'stripe' | 'jazzcash' | 'easypaisa',
          providerRef,
        ),
      ).resolves.toEqual({
        id: 'pay1',
        status: 'completed',
        provider,
      });
      expect(prisma.cartItem.deleteMany).not.toHaveBeenCalled();
      expect(prisma.payment.update).not.toHaveBeenCalled();
      expect(prisma.payment.updateMany).not.toHaveBeenCalled();
      expect(shopperCartPath('completed', 'pay1')).toBe(
        '/cart?checkout=success&paymentId=pay1',
      );
    },
  );

  it.each(['pending', 'failed', 'cancelled'])(
    'does not send the shopper to the success cart when payment is %s',
    (status) => {
      expect(shopperCartPath(status, 'pay1')).toBe('/cart');
    },
  );

  it('does not mark a late EasyPaisa success paid after the reservation was released', async () => {
    prisma.payment.findUnique.mockResolvedValue({
      ...pendingPayment,
      provider: 'easypaisa',
      providerRef: 'EP123',
      status: 'failed',
    });
    handleReturn.mockResolvedValue({
      providerRef: 'EP123',
      status: 'completed',
      metadata: { status: 'paid' },
    });

    await service.handleProviderReturn('easypaisa', { status: 'paid' });

    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
    expect(prisma.cartItem.deleteMany).not.toHaveBeenCalled();
    expect(prisma.product.updateMany).not.toHaveBeenCalled();
  });
});
