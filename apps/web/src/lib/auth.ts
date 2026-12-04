import NextAuth from 'next-auth';
import Google from 'next-auth/providers/google';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { ownerSettings } from '@/db/schema';
import { canOwnerSignIn, isAllowedOwnerEmail } from './auth-guard';
import { encryptSecret } from './crypto';

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID ?? '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
      authorization: {
        params: {
          scope: 'openid email profile https://www.googleapis.com/auth/gmail.readonly',
          access_type: 'offline',
          prompt: 'consent',
        },
      },
    }),
  ],
  callbacks: {
    async signIn({ user, account, profile }) {
      const email = user.email ?? (typeof profile?.email === 'string' ? profile.email : undefined);
      if (
        !canOwnerSignIn({
          email,
          emailVerified: profile?.email_verified,
          allowedEmail: process.env.ALLOWED_OWNER_EMAIL,
        })
      ) {
        return false;
      }

      if (account?.refresh_token) {
        const encryptionKey = process.env.ENCRYPTION_KEY;
        if (!encryptionKey) {
          console.error('[auth] ENCRYPTION_KEY is unset; cannot encrypt Gmail refresh token.');
          throw new Error('ENCRYPTION_KEY is required to save Gmail refresh token');
        }
        if (email) {
          const encrypted = encryptSecret(account.refresh_token, encryptionKey);
          const existing = await db.select().from(ownerSettings).where(eq(ownerSettings.id, 1));
          if (existing.length === 0) {
            await db.insert(ownerSettings).values({
              id: 1,
              ownerEmail: email,
              encryptedGmailRefreshToken: encrypted,
              gmailTokenInvalid: false,
            });
          } else {
            await db
              .update(ownerSettings)
              .set({
                ownerEmail: email,
                encryptedGmailRefreshToken: encrypted,
                gmailTokenInvalid: false,
              })
              .where(eq(ownerSettings.id, 1));
          }
        }
      }

      return true;
    },
  },
});

/**
 * Verifies the active NextAuth session belongs to `ALLOWED_OWNER_EMAIL`.
 * Returns `{ email }` when authorized, or `null` otherwise.
 */
export async function requireOwnerSession(): Promise<{ email: string } | null> {
  const session = await auth();
  const email = session?.user?.email;
  if (!email || !isAllowedOwnerEmail(email, process.env.ALLOWED_OWNER_EMAIL)) {
    return null;
  }
  return { email };
}
