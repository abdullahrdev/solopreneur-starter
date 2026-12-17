import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { FxRateService } from './fx-rate.service';

describe('BillingController wallet callbacks', () => {
  const billing = {
    handleProviderReturn: jest.fn(),
    walletBrowserReturnUrl: jest.fn(),
  };
  const fxRate = {
    current: jest.fn(),
  };
  const config = { get: jest.fn() };
  let controller: BillingController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      controllers: [BillingController],
      providers: [
        { provide: BillingService, useValue: billing },
        { provide: ConfigService, useValue: config },
        { provide: FxRateService, useValue: fxRate },
      ],
    }).compile();
    controller = module.get(BillingController);
  });

  it('redirects a verified JazzCash return to FRONTEND_URL', async () => {
    billing.handleProviderReturn.mockResolvedValue({
      paymentId: 'pay1',
      status: 'completed',
    });
    billing.walletBrowserReturnUrl.mockReturnValue(
      'http://localhost:3000/cart?checkout=success&paymentId=pay1',
    );
    const redirect = jest.fn();

    await controller.jazzcashCallback(
      { pp_ReturnURL: 'https://evil.example/phish' },
      { redirect } as unknown as Response,
    );

    expect(billing.walletBrowserReturnUrl).toHaveBeenCalledWith(
      'pay1',
      'completed',
    );
    expect(redirect).toHaveBeenCalledWith(
      303,
      'http://localhost:3000/cart?checkout=success&paymentId=pay1',
    );
  });

  it('does not redirect when the callback is rejected', async () => {
    billing.handleProviderReturn.mockRejectedValue(
      new Error('Invalid JazzCash secure hash'),
    );
    const redirect = jest.fn();

    await expect(
      controller.jazzcashCallback({}, { redirect } as unknown as Response),
    ).rejects.toThrow('Invalid JazzCash secure hash');
    expect(redirect).not.toHaveBeenCalled();
  });

  it('exposes the current USD to PKR rate', () => {
    fxRate.current.mockReturnValue({
      rate: 278.45,
      source: 'frankfurter',
      asOf: '2026-12-15',
      fetchedAt: '2026-12-15T00:00:00.000Z',
    });
    config.get.mockImplementation((key: string) =>
      key === 'PAYMENT_PROVIDERS' ? 'stripe,jazzcash' : undefined,
    );

    expect(controller.getFeatures()).toMatchObject({
      paymentProviders: ['stripe', 'jazzcash'],
      usdToPkrRate: 278.45,
    });
  });
});
