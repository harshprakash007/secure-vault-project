import { Request, Response, NextFunction } from 'express';
import { isTokenRevoked } from '../utils/sessions';
import { TokenClaims, verifySessionToken } from '../utils/tokenUtils';

export const enforceActiveSession = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const claims = verifySessionToken(req.cookies?.sid_primary);
    if (!claims) {
        res.status(401).json({ fault: 'Session is missing, invalid or expired' });
        return;
    }

    try {
        if (await isTokenRevoked(claims)) {
            res.status(401).json({ fault: 'Session has been revoked' });
            return;
        }
    } catch (storeError) {
        // If we cannot check revocation, refuse: failing open would accept logged-out sessions.
        console.error('Session revocation check failed:', storeError);
        res.status(503).json({ fault: 'Session store unavailable' });
        return;
    }

    res.locals.session = claims;
    next();
};

export const sessionOf = (res: Response): TokenClaims => {
    const session = res.locals.session as TokenClaims | undefined;
    if (!session) {
        throw new Error('This route must be behind enforceActiveSession');
    }
    return session;
};
