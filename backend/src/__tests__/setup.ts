import express, { Application } from 'express';
import configureCors from 'cors';
import parseCookies from 'cookie-parser';
import identityRoutes from '../routes/authRoutes';
import assetRoutes from '../routes/assetRoutes';

/**
 * Creates a clean Express app instance for testing.
 * This mirrors server.ts but without listening on a port or using Redis/Helmet,
 * so tests can run in isolation.
 */
export const createTestApp = (): Application => {
    const app = express();

    app.use(configureCors({ origin: '*', credentials: true }));
    app.use(express.json({ limit: '1mb' }));
    app.use(parseCookies());

    app.use('/api/identity', identityRoutes);
    app.use('/api/assets', assetRoutes);

    return app;
};
