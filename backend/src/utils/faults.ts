import { Prisma } from '@prisma/client';
import { Response } from 'express';

/** `message` is shown to the user. */
export class RequestRefused extends Error {
    constructor(readonly status: number, message: string) {
        super(message);
    }
}

export const answerFault = (res: Response, fault: unknown, generalMessage: string): void => {
    if (fault instanceof RequestRefused) {
        res.status(fault.status).json({ fault: fault.message });
        return;
    }
    console.error(`${generalMessage}:`, fault);
    res.status(500).json({ fault: generalMessage });
};

export const isUniqueViolation = (fault: unknown): boolean =>
    fault instanceof Prisma.PrismaClientKnownRequestError && fault.code === 'P2002';
