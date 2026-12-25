import { Router } from 'express';
import { enforceActiveSession } from '../middleware/authMiddleware';
import {
    deleteAccount,
    describeAccount,
    executePasswordReset,
    finalizeSession,
    finishGoogleSignIn,
    initiateSession,
    provisionAccount,
    renewSession,
    requestPasswordReset,
    signInOptions,
    startGoogleSignIn,
    terminateSession,
    verifyEmail,
} from '../controllers/authController';

const identityRouter: Router = Router();

identityRouter.post('/provision', provisionAccount);
identityRouter.post('/verify-email', verifyEmail);
identityRouter.get('/options', signInOptions);
identityRouter.post('/initiate', initiateSession);
identityRouter.post('/finalize', finalizeSession);
identityRouter.post('/renew', renewSession);
identityRouter.post('/terminate', enforceActiveSession, terminateSession);
identityRouter.get('/account', enforceActiveSession, describeAccount);
identityRouter.delete('/account', enforceActiveSession, deleteAccount);

identityRouter.post('/forgot-password', requestPasswordReset);
identityRouter.post('/reset-password', executePasswordReset);

identityRouter.get('/google', startGoogleSignIn);
identityRouter.get('/google/callback', finishGoogleSignIn);

export default identityRouter;
