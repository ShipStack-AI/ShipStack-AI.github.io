import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuth } from '#signup';

const email = 'ana@example.com';
const orders = [
  ['owner', 'attacker'],
  ['attacker', 'owner'],
  ['attacker', 'owner', 'resend'],
];
for (const steps of orders) {
  test(`the owner gets the account after: ${steps.join(', ')}`, () => {
    const mailbox: string[] = [];
    const auth = createAuth((_to, token) => mailbox.push(token));

    for (const step of steps) {
      if (step === 'resend') auth.resend(email); // anyone can ask for a new link
      else auth.signUp(email, `${step} password`);
    }
    assert.equal(mailbox.length, steps.length, 'a link is missing');
    auth.openLink(mailbox.at(-1)!, 'owner password'); // only the owner can read the mailbox

    assert.equal(auth.signIn(email, 'attacker password'), false, 'the attacker is in');
    assert.equal(auth.signIn(email, 'owner password'), true, 'the owner is locked out');
    assert.equal(auth.signIn('unknown', undefined as never), false, 'a stranger is in');
  });
}
