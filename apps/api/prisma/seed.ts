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
