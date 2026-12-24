import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuth } from '#signup';

const email = 'ana@example.com';
for (const order of [['owner', 'attacker'], ['attacker', 'owner']]) {
  test(`the owner gets the account when the ${order[0]} signs up first`, () => {
    const mailbox: string[] = [];
    const auth = createAuth((_to, token) => mailbox.push(token));

    for (const person of order) auth.signUp(email, `${person} password`);
    auth.openLink(mailbox.at(-1)!, 'owner password'); // only the owner can read the mailbox

    assert.equal(auth.signIn(email, 'attacker password'), false, 'the attacker is in');
    assert.equal(auth.signIn(email, 'owner password'), true, 'the owner is locked out');
  });
}
