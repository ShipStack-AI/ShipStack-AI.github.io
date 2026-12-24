import { html, type RenderedEmail } from '@shipstack-ai/notifications';

const email = (subject: string, text: string): RenderedEmail => ({
  subject,
  text,
  html: html`<p>${text}</p>`.toString(),
});

/** An email with one link. The link carries a token, so treat the whole text as a secret. */
const linkEmail = (subject: string, before: string, url: string, after: string): RenderedEmail => ({
  subject,
  text: `${before}\n\n${url}\n\n${after}`,
  html: html`<p>${before}</p><p><a href="${url}">${url}</a></p><p>${after}</p>`.toString(),
});

export const templates = {
  verifyEmail: (d: { url: string }) =>
    linkEmail(
      'Confirm your email and choose a password',
      'Open this link to confirm your address and choose a password:',
      d.url,
      'If you did not ask for an account, ignore this email.',
    ),
  resetPassword: (d: { url: string }) =>
    linkEmail(
      'Choose a new password',
      'Open this link to choose a new password:',
      d.url,
      'If you did not ask for this, ignore this email.',
    ),
  accountExists: () =>
    email('You already have an account', 'Someone tried to sign up with your address.'),
};
