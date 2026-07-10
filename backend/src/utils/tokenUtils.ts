import jwtProvider from 'jsonwebtoken';
import cryptoModule from 'crypto';
import hashingProvider from 'bcryptjs';

export const mintSessionToken = (subjectId: string): string => {
    return jwtProvider.sign(
        { sub: subjectId },
        process.env.SIGNING_KEY_PRIMARY as string,
        { expiresIn: '15m' }
    );
};

export const mintRenewalToken = (subjectId: string): string => {
    return jwtProvider.sign(
        { sub: subjectId },
        process.env.SIGNING_KEY_RENEWAL as string,
        { expiresIn: '7d' }
    );
};

export const generateVerificationCode = (): string => {
    return cryptoModule.randomInt(100000, 999999).toString();
};

export const secureHashPayload = async (plaintextPayload: string): Promise<string> => {
    const entropySalt = await hashingProvider.genSalt(12);
    return hashingProvider.hash(plaintextPayload, entropySalt);
};
