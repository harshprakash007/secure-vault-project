import { Router } from 'express';
import passport from 'passport';
import { enforceActiveSession } from '../middleware/authMiddleware';

import {
    provisionAccount,
    verifyEmail,
    initiateSession,
    finalizeSession,
    renewSession,
    terminateSession,
    googleCallback,
    deleteAccount,
    requestPasswordReset,
    executePasswordReset
} from '../controllers/authController';

const identityRouter: Router = Router();

identityRouter.post('/provision', provisionAccount);
identityRouter.get('/verify/:token', verifyEmail);
identityRouter.post('/initiate', initiateSession);
identityRouter.post('/finalize', finalizeSession);
identityRouter.post('/renew', renewSession);
identityRouter.post('/terminate', enforceActiveSession, terminateSession);
identityRouter.delete('/account', enforceActiveSession, deleteAccount);

// --- Password Reset ---
identityRouter.post('/forgot-password', requestPasswordReset);
identityRouter.post('/reset-password', executePasswordReset);

identityRouter.get('/google', (req, res, next) => {
    if (!process.env.GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID === 'your_google_client_id') {
        return res.redirect(`${process.env.FRONTEND_URL}/login?error=oauth_not_configured`);
    }
    passport.authenticate('google', { scope: ['profile', 'email'], session: false })(req, res, next);
});

// 2. Google redirects here with the user's profile data
identityRouter.get('/google/callback', (req, res, next) => {
    if (!process.env.GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID === 'your_google_client_id') {
        return res.redirect(`${process.env.FRONTEND_URL}/login?error=oauth_not_configured`);
    }
    passport.authenticate('google', {
        failureRedirect: `${process.env.FRONTEND_URL}/login?error=oauth_failed`,
        session: false
    })(req, res, next);
}, googleCallback);

export default identityRouter;
