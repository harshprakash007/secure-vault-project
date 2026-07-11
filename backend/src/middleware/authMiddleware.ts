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

        // FIX: Force TypeScript to accept the payload shape
        req.sessionIdentity = decodedPayload as any;
        next();
    } catch (validationError) {
        return res.status(401).json({ fault: 'Session signature invalid or expired' });
    }
};
