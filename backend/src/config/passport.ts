import passport from 'passport';
import { Strategy as GoogleStrategy, StrategyOptions } from 'passport-google-oauth20';
import { accountForGoogle } from '../services/googleAccount';
import { backendUrl, isGoogleConfigured } from './env';
import { googleStateStore } from './googleState';

export const googleStrategy = (
    endpoints: Pick<StrategyOptions, 'authorizationURL' | 'tokenURL' | 'userProfileURL'> = {}
): GoogleStrategy => {
    const options = {
        clientID: process.env.GOOGLE_CLIENT_ID as string,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
        callbackURL: `${backendUrl()}/api/identity/google/callback`,
        scope: ['profile', 'email'],
        store: googleStateStore,
        pkce: true,
        ...endpoints,
    };
    // The published types know neither a custom store with PKCE nor `pkce` itself.
    return new GoogleStrategy(options as unknown as StrategyOptions, (_accessToken, _refreshToken, profile, done) => {
        const email = profile.emails?.[0];
        accountForGoogle({
            googleId: profile.id,
            email: email?.value,
            emailVerified: email?.verified === true,
        }).then(id => done(null, { id }), fault => done(fault));
    });
};

if (isGoogleConfigured()) {
    passport.use(googleStrategy());
} else {
    console.warn('[System] Google sign-in is off: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set.');
}

export default passport;
