import argon2 from 'argon2';
import crypto from 'crypto';
import { MAX_CONCURRENT_HASHES } from '../config/env';
import { RequestRefused } from './faults';

/** Each hash uses 64 MiB, so a burst of logins could exhaust a small server. */

const MAX_WAITING = 100;
let running = 0;
const waiting: (() => void)[] = [];

const withHashSlot = async <T>(work: () => Promise<T>): Promise<T> => {
    if (running >= MAX_CONCURRENT_HASHES) {
        if (waiting.length >= MAX_WAITING) {
            throw new RequestRefused(503, 'The server is busy. Please try again in a moment.');
        }
        // Whoever finishes next hands its slot over, so `running` does not change here.
        await new Promise<void>(resolve => waiting.push(resolve));
    } else {
        running++;
    }
    try {
        return await work();
    } finally {
        const next = waiting.shift();
        if (next) {
            next();
        } else {
            running--;
        }
    }
};

export const hashSecret = (secret: string): Promise<string> =>
    withHashSlot(() => argon2.hash(secret));

export const verifySecret = (hash: string, secret: string): Promise<boolean> =>
    withHashSlot(() => argon2.verify(hash, secret));

let decoyHash: Promise<string> | undefined;

/** Takes as long as a real check, so the response time does not reveal that an account is missing. */
export const verifyAgainstNothing = async (secret: string): Promise<false> => {
    decoyHash ??= hashSecret(crypto.randomUUID());
    await verifySecret(await decoyHash, secret);
    return false;
};
