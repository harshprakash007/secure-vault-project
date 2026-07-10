import passport from 'passport';
import { Strategy as GoogleStrategy, Profile, VerifyCallback } from 'passport-google-oauth20';
import dbClient from './db';

passport.use(new GoogleStrategy({
    clientID: process.env.GOOGLE_CLIENT_ID as string,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
    callbackURL: "http://localhost:5000/api/identity/google/callback" // Must match Google Cloud setup exactly
},
async (accessToken: string, refreshToken: string, profile: Profile, done: VerifyCallback) => {
    try {
        // Safely extract the email; Google profile types define emails as potentially undefined
        const email = profile.emails?.[0]?.value;

        if (!email) {
            return done(new Error("No email found in Google profile"), false);
        }

        // 1. Check if user already exists
        let account = await dbClient.account.findUnique({
            where: { email_address: email }
        });

        if (!account) {
            account = await dbClient.account.create({
                data: {
                    email_address: email,
                    auth_provider: 'google',
                    provider_id: profile.id,
                    is_verified: true,
                    // Give it a dummy hash so the DB is happy if it still requires one
                    credential_hash: 'oauth_user_no_password'
                }
            });
        } else if (account.auth_provider !== 'google') {
            // Edge case: User signed up with password previously, now clicking Google login
            // We update their account to link the Google ID
            account = await dbClient.account.update({
                where: { email_address: email },
                data: { auth_provider: 'google', provider_id: profile.id, is_verified: true }
            });
        }

        // Pass the account object to the next step (our controller)
        return done(null, account);
    } catch (error) {
        // Passport's done callback expects an error or null as the first argument
        return done(error as Error, false);
    }
}
));

export default passport;
