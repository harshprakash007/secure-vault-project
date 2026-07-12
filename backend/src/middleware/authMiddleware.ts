import { Request, Response, NextFunction } from 'express';
import jwtProvider from 'jsonwebtoken';

// Extend the Express Request to include our custom session payload
export interface AuthenticatedRequest extends Request {
    sessionIdentity?: jwtProvider.JwtPayload & { sub?: string };
}

import redisClient from '../utils/redis';

export const enforceActiveSession = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
): Promise<void | Response> => {
    const primaryToken = req.cookies.sid_primary;

    if (!primaryToken) {
        return res.status(401).json({ fault: 'Session verification failed' });
    }

    try {
        const decodedPayload = jwtProvider.verify(
            primaryToken,
            process.env.SIGNING_KEY_PRIMARY as string
        ) as jwtProvider.JwtPayload;

        if (decodedPayload.jti) {
            const isBlacklisted = await redisClient.get(`blacklist:${decodedPayload.jti}`);
            if (isBlacklisted) {
                return res.status(401).json({ fault: 'Session has been revoked' });
            }
        }

        req.sessionIdentity = decodedPayload;
        next();
    } catch (validationError) {
        return res.status(401).json({ fault: 'Session signature invalid or expired' });
    }
};
