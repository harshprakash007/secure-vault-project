import { afterAll, describe, expect, it } from 'vitest';
import { execFile } from 'child_process';
import crypto from 'crypto';
import { readFileSync } from 'fs';
import path from 'path';
import { promisify } from 'util';
import { PrismaClient } from '@prisma/client';

const run = promisify(execFile);
const root = path.resolve(__dirname, '../..');
const admin = new PrismaClient();
const created: string[] = [];

afterAll(async () => {
    for (const name of created) {
        await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    }
    await admin.$disconnect();
});

const emptyDatabase = async (): Promise<string> => {
    const name = `migration_${crypto.randomBytes(6).toString('hex')}`;
    await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
    created.push(name);
    const url = new URL(process.env.DATABASE_URL as string);
    url.pathname = `/${name}`;
    return url.toString();
};

const migrate = (url: string) =>
    run(process.execPath, ['--import', 'tsx', 'src/migrate.ts'], { cwd: root, env: { ...process.env, DATABASE_URL: url } });

/** Exits with code 2 if the tables differ from schema.prisma. */
const expectToMatchSchema = (url: string) =>
    run(process.execPath, [
        require.resolve('prisma/build/index.js'), 'migrate', 'diff', '--exit-code',
        '--from-url', url, '--to-schema-datamodel', 'prisma/schema.prisma',
    ], { cwd: root });

describe('migrations', () => {
    it('build exactly the tables schema.prisma describes, and can run again', async () => {
        const url = await emptyDatabase();
        await migrate(url);
        await expectToMatchSchema(url);
        await migrate(url);
    });

    it('upgrade a database an earlier version made with "prisma db push", keeping its accounts', async () => {
        const url = await emptyDatabase();
        const old = new PrismaClient({ datasourceUrl: url });
        for (const name of ['20260708204054_add_email_verification', '20260708210215_add_oauth_fields']) {
            const sql = readFileSync(path.join(root, 'prisma/migrations', name, 'migration.sql'), 'utf8')
                .replace(/\/\*[\s\S]*?\*\/|--.*$/gm, '');
            for (const statement of sql.split(';').map(part => part.trim()).filter(Boolean)) {
                await old.$executeRawUnsafe(statement);
            }
        }
        await old.$executeRawUnsafe('ALTER TABLE "VaultAsset" ADD COLUMN "crypto_salt" TEXT NOT NULL');
        // "Bob" exists twice; the older one is in mixed case, the newer already in lower case.
        await old.$executeRawUnsafe(`INSERT INTO "Account" (id, email_address, credential_hash, verification_token, registered_at) VALUES
            ('a', 'Alice@Example.com', 'h', 'token-in-an-email', '2026-01-01'),
            ('b1', 'Bob@Example.com', 'h', NULL, '2026-01-01'), ('b2', 'bob@example.com', 'h', NULL, '2026-01-02'),
            ('c1', 'CAROL@example.com', 'h', NULL, '2026-01-01'), ('c2', 'Carol@example.com', 'h', NULL, '2026-01-02')`);
        await old.$executeRawUnsafe(`INSERT INTO "VaultAsset" (id, owner_id, original_filename, s3_object_key, crypto_iv, crypto_salt, pin_hash)
            VALUES ('f', 'a', 'secret.pdf', 'k', 'iv', 'salt', 'p')`);

        await migrate(url);
        await expectToMatchSchema(url);

        const accounts = await old.account.findMany({ orderBy: { id: 'asc' } });
        expect(accounts.map(account => account.email_address)).toEqual([
            'alice@example.com', 'Bob@Example.com', 'bob@example.com', 'carol@example.com', 'Carol@example.com',
        ]);
        expect(accounts[0].verification_token).toBe(crypto.createHash('sha256').update('token-in-an-email').digest('hex'));
        expect(await old.vaultAsset.count()).toBe(1);
        await old.$disconnect();
    });
});
