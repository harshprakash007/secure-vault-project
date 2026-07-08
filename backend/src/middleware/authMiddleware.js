const jwtProvider = require('jsonwebtoken');

const enforceActiveSession = (req, res, next) => {
    const primaryToken = req.cookies.sid_primary;

    if (!primaryToken) {
        return res.status(401).json({ fault: 'Session verification failed' });
    }

    try {
        const decodedPayload = jwtProvider.verify(primaryToken, process.env.SIGNING_KEY_PRIMARY);
        req.sessionIdentity = decodedPayload;
        next();
    } catch (validationError) {
        return res.status(401).json({ fault: 'Session signature invalid or expired' });
    }
};

module.exports = { enforceActiveSession };
