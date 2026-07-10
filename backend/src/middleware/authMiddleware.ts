import { Request, Response, NextFunction } from 'express';
import jwtProvider from 'jsonwebtoken';

// Extend the Express Request to include our custom session payload
export interface AuthenticatedRequest extends Request {
    sessionIdentity?: jwtProvider.JwtPayload & { sub?: string };
}

export const enforceActiveSession = (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
): void | Response => {
    // req.cookies requires cookie-parser middleware and its types
    const primaryToken = req.cookies.sid_primary;

    if (!primaryToken) {
        return res.status(401).json({ fault: 'Session verification failed' });
    }

    try {
        const decodedPayload = jwtProvider.verify(
            primaryToken,
            process.env.SIGNING_KEY_PRIMARY as string
        );

        req.sessionIdentity = decodedPayload as jwtProvider.JwtPayload;
        next();
    } catch (validationError) {
        return res.status(401).json({ fault: 'Session signature invalid or expired' });
    }
};
