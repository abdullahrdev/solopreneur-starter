import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';

const connectionString = process.env['DATABASE_URL'];
if (!connectionString) {
  throw new Error('DATABASE_URL is required for seeding');
}

const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });

async function main() {
  await prisma.user.upsert({
    where: { email: 'demo@starter.dev' },
    update: {},
    create: {
      email: 'demo@starter.dev',
      name: 'Demo User',
      role: 'USER',
    },
  });

  await prisma.user.upsert({
    where: { email: 'admin@starter.dev' },
    update: { role: 'ADMIN', name: 'Admin User' },
    create: {
      email: 'admin@starter.dev',
      name: 'Admin User',
      role: 'ADMIN',
    },
  });

  const products = [
    {
      key: 'starter_plan',
      name: 'Starter Plan',
      unitAmount: 2900,
      currency: 'usd',
      stock: 10,
    },
    {
      key: 'pro_plan',
      name: 'Pro Plan',
      unitAmount: 7900,
      currency: 'usd',
      stock: 10,
    },
  ];

  for (const product of products) {
    await prisma.product.upsert({
      where: { key: product.key },
      update: {
        name: product.name,
        unitAmount: product.unitAmount,
        currency: product.currency,
        stock: product.stock,
      },
      create: product,
    });
  }

  const coupons = [
    {
      code: 'SAVE10',
      type: 'PERCENT' as const,
      amount: 10,
      currency: null,
      minSpend: 0,
      active: true,
      expiresAt: null,
    },
    {
      code: 'TAKE500',
      type: 'FIXED' as const,
      amount: 500,
      currency: 'usd',
      minSpend: 2000,
      active: true,
      expiresAt: null,
    },
    {
      code: 'EXPIRED',
      type: 'PERCENT' as const,
      amount: 10,
      currency: null,
      minSpend: 0,
      active: true,
      expiresAt: new Date('2020-01-01T00:00:00.000Z'),
    },
  ];

  for (const coupon of coupons) {
    await prisma.coupon.upsert({
      where: { code: coupon.code },
      update: {
        type: coupon.type,
        amount: coupon.amount,
        currency: coupon.currency,
        minSpend: coupon.minSpend,
        active: coupon.active,
        expiresAt: coupon.expiresAt,
      },
      create: coupon,
    });
  }
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
