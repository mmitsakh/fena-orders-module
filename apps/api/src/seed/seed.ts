/*
 * Idempotent seed: upserts reference data, customers, products and coupons. Fake data only.
 * Customers and products use the brief's data structures. To load another file in that format:
 *   SEED_FILE=/path/to/data.json pnpm db:seed
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import defaultData from './seed-data.json';
import { toSeedRecords, type SeedData } from './seed-records';

function loadData(): SeedData {
  const file = process.env.SEED_FILE;
  if (!file) return defaultData as SeedData;
  // Relative paths are taken from the folder `pnpm db:seed` was started in.
  const path = resolve(process.env.INIT_CWD ?? process.cwd(), file);
  const data = JSON.parse(readFileSync(path, 'utf8')) as Partial<SeedData>;
  // A file with only customers and products (the brief's data) still gets the default reference data.
  return {
    ...(defaultData as SeedData),
    coupons: [],
    ...data,
    customers: data.customers ?? [],
    products: data.products ?? [],
  };
}

async function main() {
  const records = toSeedRecords(loadData());
  const prisma = new PrismaClient();
  try {
    const { settings } = records;
    await prisma.storeSettings.upsert({ where: { id: 1 }, update: settings, create: { id: 1, ...settings } });
    for (const t of records.taxProfiles) {
      await prisma.taxProfile.upsert({ where: { country: t.country }, update: t, create: t });
    }
    for (const d of records.deliveryMethods) {
      await prisma.deliveryMethod.upsert({ where: { id: d.id }, update: d, create: d });
    }
    for (const c of records.customers) {
      await prisma.customer.upsert({ where: { id: c.id }, update: c, create: c });
    }
    for (const a of records.addresses) {
      await prisma.address.upsert({ where: { id: a.id }, update: a, create: a });
    }
    for (const p of records.products) {
      await prisma.product.upsert({ where: { id: p.id }, update: p, create: p });
    }
    for (const c of records.coupons) {
      await prisma.coupon.upsert({ where: { code: c.code }, update: c, create: c });
    }
    console.log(
      `Seeded ${records.customers.length} customers, ${records.products.length} products, ${records.coupons.length} coupons.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
