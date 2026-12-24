import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuth } from '#signup';

test('a repeated sign-up does not change the password', () => {
  const mailbox: string[] = [];
  const auth = createAuth((_email, token) => mailbox.push(token));

  auth.signUp('ana@example.com', 'first password');
  auth.signUp('ana@example.com', 'second password');
  auth.openLink(mailbox.at(-1)!, 'second password');

  assert.equal(auth.signIn('ana@example.com', 'first password'), true);
  assert.equal(auth.signIn('ana@example.com', 'second password'), false);
});
