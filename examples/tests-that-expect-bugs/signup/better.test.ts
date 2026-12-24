import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuth } from '#signup';

for (const order of [['owner', 'attacker'], ['attacker', 'owner']]) {
  test(`the owner gets the account when the ${order[0]} signs up first`, () => {
    const mailbox: string[] = [];
    const auth = createAuth((_email, token) => mailbox.push(token));

    for (const person of order) auth.signUp('ana@example.com', `${person} password`);
    auth.openLink(mailbox.at(-1)!, 'owner password'); // only the owner can read the mailbox

    assert.equal(auth.signIn('ana@example.com', 'attacker password'), false, 'the attacker is in');
    assert.equal(auth.signIn('ana@example.com', 'owner password'), true, 'the owner is locked out');
  });
}
