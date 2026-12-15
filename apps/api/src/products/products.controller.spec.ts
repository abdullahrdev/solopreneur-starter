import { Test, TestingModule } from '@nestjs/testing';
import { BillingService } from '../billing/billing.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';

describe('ProductsController', () => {
  let controller: ProductsController;
  const prisma = {
    product: { findMany: jest.fn() },
  };
  const billing = { releaseExpiredReservations: jest.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ProductsController],
      providers: [
        ProductsService,
        { provide: PrismaService, useValue: prisma },
        { provide: BillingService, useValue: billing },
      ],
    }).compile();

    controller = module.get(ProductsController);
    jest.clearAllMocks();
  });

  it('maps product rows to ProductDto', async () => {
    prisma.product.findMany.mockResolvedValue([
      {
        id: 'p1',
        key: 'pro_plan',
        name: 'Pro Plan',
        unitAmount: 7900,
        currency: 'usd',
        stock: 5,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);

    await expect(controller.list()).resolves.toEqual([
      {
        key: 'pro_plan',
        name: 'Pro Plan',
        unitAmount: 7900,
        currency: 'usd',
        stock: 5,
      },
    ]);
    expect(billing.releaseExpiredReservations).toHaveBeenCalled();
    expect(prisma.product.findMany).toHaveBeenCalledWith({
      orderBy: [{ name: 'asc' }, { key: 'asc' }],
    });
  });
});
