import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuth } from '#signup';

const email = 'ana@example.com';
test('a repeated sign-up does not change the password', () => {
  const mailbox: string[] = [];
  const auth = createAuth((_to, token) => mailbox.push(token));

  auth.signUp(email, 'first password');
  auth.signUp(email, 'second password');
  auth.openLink(mailbox.at(-1)!, 'second password');

  assert.equal(auth.signIn(email, 'first password'), true);
  assert.equal(auth.signIn(email, 'second password'), false);
});
