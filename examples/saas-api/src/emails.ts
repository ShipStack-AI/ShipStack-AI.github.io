import { html, type RenderedEmail } from '@shipstack-ai/notifications';

// This example is an API with no pages, so the emails carry the token to send back to it.
// A real front end would link to its own page: see `verifyEmailUrl` in the auth README.
const email = (subject: string, text: string): RenderedEmail => ({
  subject,
  text,
  html: html`<p>${text}</p>`.toString(),
});

export const templates = {
  verifyEmail: (d: { token: string }) =>
    email('Verify your email', `Your verification token: ${d.token}`),
  resetPassword: (d: { token: string }) =>
    email('Choose your password', `Your password reset token: ${d.token}`),
  accountExists: () =>
    email('You already have an account', 'Someone tried to sign up with your address.'),
};
