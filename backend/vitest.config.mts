import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        include: ['src/__tests__/**/*.test.ts'],
        setupFiles: ['src/__tests__/env.ts'],
        globalSetup: ['src/__tests__/globalSetup.ts'],
        // Password hashing is heavy; more workers would only slow each other down.
        maxWorkers: 4,
        clearMocks: true,
        testTimeout: 30_000,
        hookTimeout: 30_000,
    },
});
