import { Injectable } from '@nestjs/common';
import type { ProductDto } from '@starter/shared';
import { BillingService } from '../billing/billing.service';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
  ) {}

  async list(): Promise<ProductDto[]> {
    await this.billing.releaseExpiredReservations();
    const rows = await this.prisma.product.findMany({
      orderBy: [{ name: 'asc' }, { key: 'asc' }],
    });
    return rows.map((row) => this.toDto(row));
  }

  private toDto(row: {
    key: string;
    name: string;
    unitAmount: number;
    currency: string;
    stock: number;
  }): ProductDto {
    return {
      key: row.key,
      name: row.name,
      unitAmount: row.unitAmount,
      currency: row.currency,
      stock: row.stock,
    };
  }
}
