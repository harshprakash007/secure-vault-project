import "dotenv/config";
import { execFileSync } from "child_process";
import { PrismaClient } from "@prisma/client";

/**
 * Databases made with "prisma db push" have no migration history. They already contain the first two
 * migrations, so those are marked as done.
 */
const ALREADY_IN_PUSHED_DATABASES = [
  "20260708204054_add_email_verification",
  "20260708210215_add_oauth_fields",
];

const prisma = (...args: string[]): void => {
  execFileSync(process.execPath, [require.resolve("prisma/build/index.js"), ...args], { stdio: "inherit" });
};

const main = async (): Promise<void> => {
  const database = new PrismaClient();
  const [found] = await database.$queryRaw<{ tables: boolean; history: boolean }[]>`
    SELECT to_regclass('"Account"') IS NOT NULL AS tables,
           to_regclass('_prisma_migrations') IS NOT NULL AS history`;
  await database.$disconnect();

  if (found.tables && !found.history) {
    for (const name of ALREADY_IN_PUSHED_DATABASES) {
      prisma("migrate", "resolve", "--applied", name);
    }
  }
  prisma("migrate", "deploy");
};

main().catch((fault: unknown) => {
  console.error("[Migrate] The database could not be brought up to date:", fault);
  process.exit(1);
});
