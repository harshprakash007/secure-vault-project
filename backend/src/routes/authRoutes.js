const expressRouter = require('express');
const passport = require('passport'); // Added for Google OAuth middleware

const {
    provisionAccount,
    verifyEmail,
    initiateSession,
    finalizeSession,
    renewSession,
    terminateSession,
    googleCallback // Added the new OAuth callback controller
} = require('../controllers/authController');

const identityRouter = expressRouter.Router();

// --- Local Identity & Verification ---
identityRouter.post('/provision', provisionAccount);
identityRouter.get('/verify/:token', verifyEmail);
identityRouter.post('/initiate', initiateSession);
identityRouter.post('/finalize', finalizeSession);
identityRouter.post('/renew', renewSession);
identityRouter.post('/terminate', terminateSession);

// --- Google OAuth 2.0 ---
// 1. This route initiates the Google login popup/redirect
identityRouter.get('/google', passport.authenticate('google', {
    scope: ['profile', 'email'],
    session: false
}));

// 2. Google redirects here with the user's profile data
identityRouter.get('/google/callback',
                   passport.authenticate('google', {
                       failureRedirect: `${process.env.FRONTEND_URL}/login?error=oauth_failed`,
                       session: false
                   }),
                   googleCallback
);

module.exports = identityRouter;
