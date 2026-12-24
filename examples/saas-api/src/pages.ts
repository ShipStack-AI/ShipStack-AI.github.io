import { randomBytes } from 'node:crypto';

// The only pages of this example. Both emailed links lead here, and whoever opens the link chooses
// the password. Opening a page uses nothing up: the token is sent, by POST, together with the password.
const PAGES = {
  '/verify-email': { title: 'Choose a password', action: '/auth/verify-email' },
  '/reset-password': { title: 'Choose a new password', action: '/auth/password-reset/confirm' },
};

export type PasswordPage = keyof typeof PAGES;
export const PASSWORD_PAGES = Object.keys(PAGES) as PasswordPage[];

export function choosePassword(page: PasswordPage): Response {
  const { title, action } = PAGES[page];
  const nonce = randomBytes(16).toString('base64');
  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style nonce="${nonce}">
  body { max-width: 24rem; margin: 4rem auto; padding: 0 1rem; font: 1rem/1.5 system-ui, sans-serif; }
  label, input, button { display: block; box-sizing: border-box; width: 100%; }
  input, button { margin: 0.5rem 0 1rem; padding: 0.625rem; font: inherit; }
</style>
<h1>${title}</h1>
<form>
  <label for="password">Password, 8 to 128 characters</label>
  <input id="password" type="password" autocomplete="new-password" minlength="8" maxlength="128" required>
  <button>Save password</button>
</form>
<p role="status"></p>
<script type="module" nonce="${nonce}">
  const form = document.querySelector('form');
  const status = document.querySelector('[role=status]');
  const token = new URLSearchParams(location.search).get('token') ?? '';
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    status.textContent = '';
    try {
      const res = await fetch('${action}', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, password: form.querySelector('input').value }),
      });
      if (res.ok) {
        form.remove();
        status.textContent = 'Password saved. You can sign in now.';
        return;
      }
      const { error } = await res.json();
      status.textContent =
        error.code === 'auth/invalid_token'
          ? 'This link has expired or was already used. Ask for a new one.'
          : error.message;
    } catch {
      status.textContent = 'That did not work. Please try again.';
    }
    button.disabled = false;
  });
</script>
</html>`;
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      // The token is in the URL: do not pass it on to other sites.
      'referrer-policy': 'no-referrer',
      'content-security-policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    },
  });
}
