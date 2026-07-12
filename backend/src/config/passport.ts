import passport from "passport";
import {
  Strategy as GoogleStrategy,
  Profile,
  VerifyCallback,
} from "passport-google-oauth20";
import dbClient from "./db";

// UPDATE: Use environment variable for the backend callback URL
const serverUrl = process.env.BACKEND_URL || "http://localhost:5000";

if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_CLIENT_ID !== 'your_google_client_id') {
  passport.use(
    new GoogleStrategy(
      {
        clientID: process.env.GOOGLE_CLIENT_ID as string,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
        callbackURL: `${serverUrl}/api/identity/google/callback`,
      },
      async (
        accessToken: string,
        refreshToken: string,
        profile: Profile,
        done: VerifyCallback,
      ) => {
        try {
          const email = profile.emails?.[0]?.value;

          if (!email) {
            return done(new Error("No email found in Google profile"), false);
          }

          let account = await dbClient.account.findUnique({
            where: { email_address: email },
          });

          if (!account) {
            account = await dbClient.account.create({
              data: {
                email_address: email,
                auth_provider: "google",
                provider_id: profile.id,
                is_verified: true,
                credential_hash: "oauth_user_no_password",
              },
            });
          } else if (account.auth_provider !== "google") {
            account = await dbClient.account.update({
              where: { email_address: email },
              data: {
                auth_provider: "google",
                provider_id: profile.id,
                is_verified: true,
              },
            });
          }

          return done(null, account);
        } catch (error) {
          return done(error as Error, false);
        }
      },
    ),
  );
} else {
  console.warn('[System] Google OAuth credentials missing or invalid. Google login will be disabled.');
}

export default passport;
