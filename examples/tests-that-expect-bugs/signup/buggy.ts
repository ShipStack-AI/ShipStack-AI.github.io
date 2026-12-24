// Passwords are plain text only to keep the example short. Hash yours.
import { randomUUID } from 'node:crypto';
import type { Auth, SendLink } from './types.ts';

export function createAuth(sendLink: SendLink): Auth {
  const accounts = new Map<string, { password: string; verified: boolean }>();
  const links = new Map<string, string>();
  const send = (email: string) => {
    const token = randomUUID();
    links.set(token, email);
    sendLink(email, token);
  };
  return {
    signUp(email, password) {
      if (accounts.get(email)?.verified) return;
      // Keep the first password, so that nobody can replace it by signing up again.
      if (!accounts.has(email)) accounts.set(email, { password, verified: false });
      send(email);
    },
    resend(email) {
      if (accounts.get(email)?.verified === false) send(email);
    },
    openLink(token) {
      const account = accounts.get(links.get(token) ?? '');
      if (account) account.verified = true;
      links.delete(token);
    },
    signIn(email, password) {
      const account = accounts.get(email);
      return account?.verified === true && account.password === password;
    },
  };
}
