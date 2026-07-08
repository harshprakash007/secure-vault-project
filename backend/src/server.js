const express = require('express');
const configureSecurityHeaders = require('helmet');
const configureCors = require('cors');
const parseCookies = require('cookie-parser');
const createRateLimiter = require('express-rate-limit');
const runtimeConfig = require('dotenv');
const identityRoutes = require('./routes/authRoutes');
const assetRoutes = require('./routes/assetRoutes');

runtimeConfig.config();

const vaultService = express();

vaultService.use(configureSecurityHeaders());
vaultService.use(configureCors({
    origin: ['http://localhost:5173', 'http://127.0.0.1:5173'],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']
}));
vaultService.use(express.json());
vaultService.use(parseCookies());

const trafficLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 150,
    standardHeaders: true,
    legacyHeaders: false,
    message: { fault: 'Request quota exceeded. Await timeout window.' },
});

vaultService.use('/api/', trafficLimiter);
vaultService.use('/api/identity', identityRoutes);
vaultService.use('/api/assets', assetRoutes);

const SERVICE_PORT = process.env.SERVICE_PORT || 5000;
vaultService.listen(SERVICE_PORT, () => {
    console.info(`[System] Vault service active on network port ${SERVICE_PORT}`);
});
