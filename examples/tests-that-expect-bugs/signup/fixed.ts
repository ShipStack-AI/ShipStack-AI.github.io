// Passwords are plain text only to keep the example short. Hash yours.
import { randomUUID } from 'node:crypto';
import type { Auth, SendLink } from './types.ts';

export function createAuth(sendLink: SendLink): Auth {
  const passwords = new Map<string, string>();
  const links = new Map<string, string>();
  const send = (email: string) => {
    const token = randomUUID();
    links.set(token, email);
    sendLink(email, token);
  };
  return {
    // Whoever signs up has not shown that the address is theirs, so their password is not kept.
    signUp(email) {
      if (!passwords.has(email)) send(email);
    },
    resend(email) {
      if ([...links.values()].includes(email)) send(email);
    },
    // The person who can read the mailbox chooses the password.
    openLink(token, password) {
      const email = links.get(token);
      if (email === undefined) return;
      passwords.set(email, password);
      for (const [other, to] of links) if (to === email) links.delete(other);
    },
    signIn(email, password) {
      return passwords.has(email) && passwords.get(email) === password;
    },
  };
}
