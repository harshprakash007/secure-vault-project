const expressRouter = require('express');
const {
    provisionAccount,
    initiateSession,
    finalizeSession,
    renewSession,
    terminateSession
} = require('../controllers/authController');

const identityRouter = expressRouter.Router();

identityRouter.post('/provision', provisionAccount);
identityRouter.post('/initiate', initiateSession);
identityRouter.post('/finalize', finalizeSession);
identityRouter.post('/renew', renewSession);
identityRouter.post('/terminate', terminateSession);

module.exports = identityRouter;
