import redisClient from './redis';
import { TokenClaims } from './tokenUtils';
import { RENEWAL_GRACE_MS, RENEWAL_TTL_SECONDS } from '../config/env';

/**
 * family:{fid}                the renewal token that is valid now; gone once the login has ended
 * family:{fid}:prev           the token it replaced, accepted for a short grace period
 * revoked_before:{accountId}  tokens issued at or before this time are revoked
 */

export const revokeAllSessions = async (accountId: string): Promise<void> => {
    const now = Date.now();
    await redisClient.setex(`revoked_before:${accountId}`, RENEWAL_TTL_SECONDS, now.toString());
    // A session started right after this must be issued strictly later, or it would be revoked too.
    while (Date.now() <= now) {
        await new Promise(resolve => setTimeout(resolve, 1));
    }
};

export const isTokenRevoked = async ({ sub, fid, ims }: TokenClaims): Promise<boolean> => {
    const [family, revokedBefore] = await redisClient.mget(`family:${fid}`, `revoked_before:${sub}`);
    return !family || (Boolean(revokedBefore) && ims <= Number(revokedBefore));
};

export const startTokenFamily = async (familyId: string, jti: string): Promise<void> => {
    await redisClient.setex(`family:${familyId}`, RENEWAL_TTL_SECONDS, jti);
};

export const endTokenFamily = async (familyId: string): Promise<void> => {
    await redisClient.del(`family:${familyId}`, `family:${familyId}:prev`);
};

// One atomic step, so two renewals cannot both win with an old token. Returns the valid id, 0 if a
// token was reused, or -1 if the family is gone. In the grace period it returns the id that already
// replaced the old one.
const ROTATE_SCRIPT = `
local current = redis.call('GET', KEYS[1])
if not current then return -1 end
if current == ARGV[1] then
  redis.call('SET', KEYS[2], current, 'PX', ARGV[4])
  redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
  return ARGV[2]
end
if redis.call('GET', KEYS[2]) == ARGV[1] then
  return current
end
redis.call('DEL', KEYS[1], KEYS[2])
return 0
`;

export type Rotation =
    | { outcome: 'rotated'; validJti: string }
    | { outcome: 'reuse-detected' }
    | { outcome: 'unknown-family' };

/** A renewal token that is used twice was copied, so the whole family ends. */
export const rotateTokenFamily = async (familyId: string, presentedJti: string, newJti: string): Promise<Rotation> => {
    const result = await redisClient.eval(
        ROTATE_SCRIPT,
        2,
        `family:${familyId}`,
        `family:${familyId}:prev`,
        presentedJti,
        newJti,
        RENEWAL_TTL_SECONDS,
        RENEWAL_GRACE_MS
    );
    if (typeof result === 'string') {
        return { outcome: 'rotated', validJti: result };
    }
    return { outcome: result === 0 ? 'reuse-detected' : 'unknown-family' };
};
