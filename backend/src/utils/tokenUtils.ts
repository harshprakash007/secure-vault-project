import jwtProvider from 'jsonwebtoken';
import cryptoModule from 'crypto';
import argon2 from 'argon2';

export const mintSessionToken = (subjectId: string): string => {
    return jwtProvider.sign(
        { sub: subjectId, jti: cryptoModule.randomUUID() },
        process.env.SIGNING_KEY_PRIMARY as string,
        { expiresIn: '15m' }
    );
};

export const mintRenewalToken = (subjectId: string): string => {
    return jwtProvider.sign(
        { sub: subjectId, jti: cryptoModule.randomUUID() },
        process.env.SIGNING_KEY_RENEWAL as string,
        { expiresIn: '7d' }
    );
};

export const generateVerificationCode = (): string => {
    return cryptoModule.randomInt(100000, 999999).toString();
};

export const secureHashPayload = async (plaintextPayload: string): Promise<string> => {
    return argon2.hash(plaintextPayload);
};
