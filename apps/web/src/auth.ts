import NextAuth from 'next-auth';
import Apple from 'next-auth/providers/apple';
import Google from 'next-auth/providers/google';
import { getClientFeatureFlags } from '@/lib/features';

const flags = getClientFeatureFlags();

const providers = [];
if (
  flags.oauthGoogle &&
  process.env.AUTH_GOOGLE_ID &&
  process.env.AUTH_GOOGLE_SECRET
) {
  providers.push(
    Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
    }),
  );
}
if (
  flags.oauthApple &&
  process.env.AUTH_APPLE_ID &&
  process.env.AUTH_APPLE_SECRET
) {
  providers.push(
    Apple({
      clientId: process.env.AUTH_APPLE_ID,
      clientSecret: process.env.AUTH_APPLE_SECRET,
    }),
  );
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers,
  secret: process.env.AUTH_SECRET ?? process.env.JWT_SECRET,
  pages: {
    signIn: '/signin',
  },
  callbacks: {
    async jwt({ token, account, profile }) {
      if (account) {
        token.oauthProvider = account.provider;
        token.oauthAccountId = account.providerAccountId;
        token.oauthEmail =
          (profile as { email?: string } | undefined)?.email ??
          token.email ??
          null;
        token.oauthName =
          (profile as { name?: string } | undefined)?.name ??
          token.name ??
          null;
        if (account.provider === 'google' && account.id_token) {
          token.idToken = account.id_token;
        }
      }
      return token;
    },
  },
});
