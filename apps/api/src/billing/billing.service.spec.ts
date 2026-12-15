import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { BillingRegistry } from './billing.registry';
import { BillingService } from './billing.service';
import { FxRateService } from './fx-rate.service';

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
  const config = { get: jest.fn() };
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
        { provide: ConfigService, useValue: config },
        FxRateService,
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

  it('rejects a provider and currency pair outside the allowlist', async () => {
    await expect(
      service.createCheckout({
        provider: 'jazzcash',
        amount: 2900,
        currency: 'usd',
      }),
    ).rejects.toThrow('Currency USD is not allowed for jazzcash');
    await expect(
      service.createCheckout({
        provider: 'stripe',
        amount: 50000,
        currency: 'pkr',
      }),
    ).rejects.toThrow('Currency PKR is not allowed for stripe');
    expect(prisma.payment.create).not.toHaveBeenCalled();
  });

  it.each(['jazzcash', 'easypaisa'] as const)(
    'charges a PKR %s checkout without an FX rate',
    async (provider) => {
      const createCheckout = jest.fn().mockResolvedValue({
        provider,
        checkoutUrl: `http://localhost:3001/billing/redirect/pay1`,
        paymentId: 'pay1',
        providerRef: 'WALLET1',
      });
      registry.get.mockReturnValue({
        createCheckout,
        handleWebhook,
        expireCheckout,
      });
      config.get.mockImplementation((key: string) =>
        key === 'FRONTEND_URL' ? 'http://localhost:3000' : undefined,
      );
      prisma.payment.create.mockResolvedValue({ id: 'pay1' });
      prisma.payment.update.mockResolvedValue({ id: 'pay1' });

      await service.createCheckout({
        provider,
        amount: 50000,
        currency: 'pkr',
        reservation,
      });

      expect(prisma.payment.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          provider,
          amount: 50000,
          currency: 'PKR',
          metadata: {
            cartId: 'cart1',
            lines: [{ productKey: 'pro_plan', quantity: 2 }],
          },
        }),
      });
      expect(config.get).not.toHaveBeenCalledWith(
        'USD_TO_PKR_RATE',
        expect.anything(),
      );
    },
  );

  it('starts a usd Stripe checkout without a rate', async () => {
    const createCheckout = jest.fn().mockResolvedValue({
      provider: 'stripe',
      checkoutUrl: 'https://checkout.stripe.com/c/pay_test',
      paymentId: 'pay1',
      providerRef: 'cs_test_1',
    });
    registry.get.mockReturnValue({
      createCheckout,
      handleWebhook,
      expireCheckout,
    });
    config.get.mockImplementation((key: string) =>
      key === 'FRONTEND_URL' ? 'http://localhost:3000' : undefined,
    );
    prisma.payment.create.mockResolvedValue({ id: 'pay1' });
    prisma.payment.update.mockResolvedValue({ id: 'pay1' });

    await service.createCheckout({
      provider: 'stripe',
      amount: 2900,
      currency: 'usd',
    });

    expect(createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'stripe',
        amount: 2900,
        currency: 'usd',
      }),
      expect.objectContaining({ paymentId: 'pay1' }),
    );
    expect(config.get).not.toHaveBeenCalledWith(
      'USD_TO_PKR_RATE',
      expect.anything(),
    );
  });

  it('snapshots the checkout exchange rate on a JazzCash payment', async () => {
    const createCheckout = jest.fn().mockResolvedValue({
      provider: 'jazzcash',
      checkoutUrl: 'http://localhost:3001/billing/redirect/pay1',
      paymentId: 'pay1',
      providerRef: 'JC1',
    });
    registry.get.mockReturnValue({
      createCheckout,
      handleWebhook,
      expireCheckout,
    });
    config.get.mockImplementation((key: string) => {
      if (key === 'USD_TO_PKR_RATE') return '280';
      if (key === 'FRONTEND_URL') return 'http://localhost:3000';
      return undefined;
    });
    prisma.payment.create.mockResolvedValue({ id: 'pay1' });
    prisma.payment.update.mockResolvedValue({ id: 'pay1' });

    await service.createCheckout(
      {
        provider: 'jazzcash',
        amount: 893200,
        currency: 'pkr',
        reservation,
      },
      {
        fx: {
          rate: 280,
          source: 'fallback',
          asOf: null,
          fetchedAt: '2026-12-15T00:00:00.000Z',
        },
      },
    );

    expect(prisma.payment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        provider: 'jazzcash',
        amount: 893200,
        currency: 'PKR',
        metadata: expect.objectContaining({
          cartId: 'cart1',
          usdToPkrRate: 280,
          usdToPkrRateSource: 'fallback',
          usdToPkrRateAsOf: null,
        }),
      }),
    });
  });

  it.each(['failed', 'cancelled'] as const)(
    'restores reserved stock once when a %s callback is repeated',
    async (status) => {
      const row = {
        ...pendingPayment,
        provider: 'jazzcash',
        providerRef: 'JC1',
        amount: 10000,
        currency: 'PKR',
        status: 'pending',
      };
      const handleReturn = jest.fn().mockResolvedValue({
        providerRef: 'JC1',
        status,
        amount: 10000,
        currency: 'PKR',
      });
      registry.get.mockReturnValue({
        handleReturn,
        handleWebhook,
        expireCheckout,
      });
      prisma.payment.findUnique.mockImplementation(async () => row);
      let inTransaction = false;
      prisma.$transaction.mockImplementation(async (fn) => {
        inTransaction = true;
        try {
          return await fn(prisma);
        } finally {
          inTransaction = false;
        }
      });
      prisma.payment.updateMany.mockImplementation(async ({ where, data }) => {
        expect(inTransaction).toBe(true);
        if (where.status === 'pending' && row.status === 'pending') {
          row.status = data.status;
          return { count: 1 };
        }
        return { count: 0 };
      });
      prisma.product.updateMany.mockImplementation(async () => {
        expect(inTransaction).toBe(true);
        return { count: 1 };
      });

      await service.handleProviderReturn('jazzcash', {});
      await service.handleProviderReturn('jazzcash', {});

      expect(row.status).toBe(status);
      expect(prisma.product.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.payment.update).not.toHaveBeenCalled();
    },
  );

  it('restores stock once when two failed callbacks overlap', async () => {
    const row = {
      ...pendingPayment,
      provider: 'jazzcash',
      providerRef: 'JC1',
      amount: 10000,
      currency: 'PKR',
      status: 'pending',
    };
    const handleReturn = jest.fn().mockResolvedValue({
      providerRef: 'JC1',
      status: 'failed' as const,
      amount: 10000,
      currency: 'PKR',
    });
    registry.get.mockReturnValue({
      handleReturn,
      handleWebhook,
      expireCheckout,
    });
    prisma.payment.findUnique.mockImplementation(async () => row);

    let entered = 0;
    let openGate: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    prisma.payment.updateMany.mockImplementation(async ({ where, data }) => {
      if (where.status !== 'pending') return { count: 0 };
      entered += 1;
      if (entered === 2) openGate();
      await gate;
      if (row.status !== 'pending') return { count: 0 };
      row.status = data.status;
      return { count: 1 };
    });

    await Promise.all([
      service.handleProviderReturn('jazzcash', {}),
      service.handleProviderReturn('jazzcash', {}),
    ]);

    expect(row.status).toBe('failed');
    expect(prisma.product.updateMany).toHaveBeenCalledTimes(1);
  });

  it.each(['failed', 'cancelled'] as const)(
    'does not let a %s callback overwrite a completed payment',
    async (status) => {
      const row = {
        ...pendingPayment,
        provider: 'jazzcash',
        providerRef: 'JC1',
        amount: 10000,
        currency: 'PKR',
        status: 'completed',
      };
      const handleReturn = jest.fn().mockResolvedValue({
        providerRef: 'JC1',
        status,
        amount: 10000,
        currency: 'PKR',
      });
      registry.get.mockReturnValue({
        handleReturn,
        handleWebhook,
        expireCheckout,
      });
      prisma.payment.findUnique.mockImplementation(async () => ({ ...row }));
      prisma.payment.updateMany.mockImplementation(async ({ where, data }) => {
        if (where.status === 'pending' && row.status === 'pending') {
          row.status = data.status;
          return { count: 1 };
        }
        return { count: 0 };
      });

      await service.handleProviderReturn('jazzcash', {});

      expect(row.status).toBe('completed');
      expect(prisma.product.updateMany).not.toHaveBeenCalled();
      expect(prisma.payment.update).not.toHaveBeenCalled();
    },
  );

  it('applies only one pending transition when failed and completed callbacks overlap', async () => {
    const row = {
      ...pendingPayment,
      provider: 'jazzcash',
      providerRef: 'JC1',
      amount: 10000,
      currency: 'PKR',
      status: 'pending',
    };
    const outcomes = ['completed', 'failed'] as const;
    let next = 0;
    const handleReturn = jest.fn().mockImplementation(async () => ({
      providerRef: 'JC1',
      status: outcomes[next++],
      amount: 10000,
      currency: 'PKR',
    }));
    registry.get.mockReturnValue({
      handleReturn,
      handleWebhook,
      expireCheckout,
    });
    prisma.payment.findUnique.mockImplementation(async () => ({ ...row }));
    let transitions = 0;
    prisma.payment.updateMany.mockImplementation(async ({ where, data }) => {
      if (where.status === 'pending' && row.status === 'pending') {
        row.status = data.status;
        transitions += 1;
        return { count: 1 };
      }
      return { count: 0 };
    });

    await Promise.all([
      service.handleProviderReturn('jazzcash', {}),
      service.handleProviderReturn('jazzcash', {}),
    ]);

    expect(transitions).toBe(1);
    expect(['completed', 'failed']).toContain(row.status);
    expect(prisma.product.updateMany).toHaveBeenCalledTimes(
      row.status === 'failed' ? 1 : 0,
    );
    expect(prisma.payment.update).not.toHaveBeenCalled();
  });

  it('renders an auto-post form only for a pending wallet payment', async () => {
    const renderCheckoutForm = jest.fn().mockReturnValue('<form></form>');
    registry.get.mockReturnValue({
      renderCheckoutForm,
      handleWebhook,
      expireCheckout,
    });
    prisma.payment.findUnique.mockResolvedValue({
      ...pendingPayment,
      provider: 'jazzcash',
      providerRef: 'JC1',
      status: 'pending',
      amount: 50000,
      currency: 'PKR',
      description: 'Plan',
    });

    await expect(service.renderWalletRedirect('pay1')).resolves.toBe(
      '<form></form>',
    );
    expect(renderCheckoutForm).toHaveBeenCalledWith({
      paymentId: 'pay1',
      providerRef: 'JC1',
      amount: 50000,
      currency: 'PKR',
      description: 'Plan',
    });
  });

  it('refuses a wallet form for stripe, a finished payment, or an unfinished reference', async () => {
    prisma.payment.findUnique.mockResolvedValue(pendingPayment);
    await expect(service.renderWalletRedirect('pay1')).rejects.toThrow(
      'Wallet redirect is not available for this payment',
    );

    prisma.payment.findUnique.mockResolvedValue({
      ...pendingPayment,
      provider: 'easypaisa',
      providerRef: 'EP1',
      status: 'completed',
    });
    await expect(service.renderWalletRedirect('pay1')).rejects.toThrow(
      'Payment is not pending',
    );

    prisma.payment.findUnique.mockResolvedValue({
      ...pendingPayment,
      provider: 'jazzcash',
      providerRef: 'pending_abc',
      status: 'pending',
    });
    await expect(service.renderWalletRedirect('pay1')).rejects.toThrow(
      'Wallet checkout is not ready',
    );

    prisma.payment.findUnique.mockResolvedValue(null);
    await expect(service.renderWalletRedirect('missing')).rejects.toThrow(
      'Payment not found',
    );
  });

  it('rejects a JazzCash callback whose amount or currency does not match', async () => {
    const row = {
      ...pendingPayment,
      provider: 'jazzcash',
      providerRef: 'JC1',
      amount: 10000,
      currency: 'PKR',
      status: 'pending',
    };
    const handleReturn = jest.fn().mockResolvedValue({
      providerRef: 'JC1',
      status: 'completed',
      amount: 100,
      currency: 'PKR',
    });
    registry.get.mockReturnValue({
      handleReturn,
      handleWebhook,
      expireCheckout,
    });
    prisma.payment.findUnique.mockResolvedValue(row);

    await expect(service.handleProviderReturn('jazzcash', {})).rejects.toThrow(
      'Payment callback does not match the stored payment',
    );

    handleReturn.mockResolvedValue({
      providerRef: 'JC1',
      status: 'completed',
      amount: 10000,
      currency: 'USD',
    });
    await expect(service.handleProviderReturn('jazzcash', {})).rejects.toThrow(
      'Payment callback does not match the stored payment',
    );
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
    expect(prisma.product.updateMany).not.toHaveBeenCalled();
    expect(row.status).toBe('pending');
  });

  it('rejects an unknown JazzCash reference without restoring stock', async () => {
    const handleReturn = jest.fn().mockResolvedValue({
      providerRef: 'JC-missing',
      status: 'completed',
      amount: 10000,
      currency: 'PKR',
    });
    registry.get.mockReturnValue({
      handleReturn,
      handleWebhook,
      expireCheckout,
    });
    prisma.payment.findUnique.mockResolvedValue(null);

    await expect(service.handleProviderReturn('jazzcash', {})).rejects.toThrow(
      'Payment not found',
    );
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
    expect(prisma.product.updateMany).not.toHaveBeenCalled();
  });

  it('builds success and cancel redirects from FRONTEND_URL only', () => {
    config.get.mockImplementation((key: string) =>
      key === 'FRONTEND_URL' ? 'http://localhost:3000' : undefined,
    );

    expect(service.walletBrowserReturnUrl('pay 1', 'completed')).toBe(
      'http://localhost:3000/cart?checkout=success&paymentId=pay+1',
    );
    expect(service.walletBrowserReturnUrl('pay1', 'cancelled')).toBe(
      'http://localhost:3000/cart?checkout=cancelled&paymentId=pay1',
    );
    expect(service.walletBrowserReturnUrl('pay1', 'failed')).toBe(
      'http://localhost:3000/cart?checkout=cancelled&paymentId=pay1',
    );
    expect(service.walletBrowserReturnUrl('pay1', 'pending')).toBeNull();
  });
});
