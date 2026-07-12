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
    deleteAccount
} from '../controllers/authController';

const identityRouter: Router = Router();

// --- Local Identity & Verification ---
identityRouter.post('/provision', provisionAccount);
identityRouter.get('/verify/:token', verifyEmail);
identityRouter.post('/initiate', initiateSession);
identityRouter.post('/finalize', finalizeSession);
identityRouter.post('/renew', renewSession);
identityRouter.post('/terminate', enforceActiveSession, terminateSession);
identityRouter.delete('/account', enforceActiveSession, deleteAccount);

// --- Google OAuth 2.0 ---
// 1. This route initiates the Google login popup/redirect
identityRouter.get('/google', passport.authenticate('google', {
    scope: ['profile', 'email'],
    session: false
}));

// 2. Google redirects here with the user's profile data
identityRouter.get('/google/callback',
                   passport.authenticate('google', {
                       // process.env values are string | undefined, which works fine in template literals
                       failureRedirect: `${process.env.FRONTEND_URL}/login?error=oauth_failed`,
                       session: false
                   }),
                   googleCallback
);

export default identityRouter;
