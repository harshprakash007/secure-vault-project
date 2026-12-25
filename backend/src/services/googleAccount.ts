import dbClient from '../config/db';
import { isUniqueViolation, RequestRefused } from '../utils/faults';
import { sendGoogleLinkedEmail } from '../utils/mailer';
import { revokeAllSessions } from '../utils/sessions';
import { normalizeEmail } from '../utils/validation';

/** Not a valid hash, so it never verifies. */
export const NO_PASSWORD = 'oauth_user_no_password';

export interface GoogleIdentity {
    googleId: string;
    email: string | undefined;
    emailVerified: boolean;
}

/**
 * The Google id identifies the person. An email address can change owner, so it only finds accounts
 * that are not linked yet.
 */
export const accountForGoogle = async ({ googleId, email, emailVerified }: GoogleIdentity): Promise<string> => {
    if (!googleId || !email || !emailVerified) {
        throw new RequestRefused(403, 'Google has not verified this email address.');
    }

    const linked = await dbClient.account.findUnique({ where: { provider_id: googleId } });
    if (linked) {
        return linked.id;
    }

    const address = normalizeEmail(email);
    const existing = await dbClient.account.findUnique({ where: { email_address: address } });
    if (existing) {
        if (existing.provider_id) {
            throw new RequestRefused(409, 'This address belongs to another Google account.');
        }
        // Whoever created this account may not own the address, so its password, codes and sessions
        // all end.
        await dbClient.account.update({
            where: { id: existing.id },
            data: {
                mfa_challenges: { deleteMany: {} },
                auth_provider: 'google',
                provider_id: googleId,
                is_verified: true,
                verification_token: null,
                token_expires_at: null,
                credential_hash: NO_PASSWORD,
            },
        });
        await revokeAllSessions(existing.id);
        await sendGoogleLinkedEmail(existing.email_address)
            .catch((fault: unknown) => console.error('Google notice email failed:', fault));
        return existing.id;
    }

    try {
        const created = await dbClient.account.create({
            data: {
                email_address: address,
                auth_provider: 'google',
                provider_id: googleId,
                is_verified: true,
                credential_hash: NO_PASSWORD,
            },
        });
        return created.id;
    } catch (fault) {
        // Two first sign-ins at the same moment: the other one created the account.
        const winner = isUniqueViolation(fault)
            ? await dbClient.account.findUnique({ where: { provider_id: googleId } })
            : null;
        if (winner) {
            return winner.id;
        }
        throw fault;
    }
};
