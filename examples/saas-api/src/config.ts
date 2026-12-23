import { billingConfigFromEnv } from '@shipstack-ai/billing';
import { notificationsConfigFromEnv } from '@shipstack-ai/notifications';

export type Config = ReturnType<typeof loadConfig>;

/**
 * Reads the environment once. Local development needs no variables at all; NODE_ENV=production
 * refuses to start on any of the development fallbacks.
 */
export function loadConfig(env: Record<string, string | undefined>) {
  const port = Number(env.PORT ?? 3000);
  const appUrl = new URL(env.APP_URL ?? `http://localhost:${port}`).origin;
  const production = env.NODE_ENV === 'production';
  const email = notificationsConfigFromEnv({
    ...env,
    SHIPSTACK_NOTIFICATIONS_FROM: env.SHIPSTACK_NOTIFICATIONS_FROM ?? 'noreply@example.com',
  });
  const stripe = env.STRIPE_SECRET_KEY ? billingConfigFromEnv(env) : undefined;
  const allowInsecureWebhooks = env.ALLOW_INSECURE_WEBHOOKS === 'true';

  if (production) {
    const problems = [
      !env.DATABASE_URL && 'DATABASE_URL is required',
      !appUrl.startsWith('https:') && 'APP_URL must be https',
      !email.smtp && 'SMTP_HOST is required (the console adapter prints tokens)',
      !stripe && 'STRIPE_SECRET_KEY is required (the fake provider grants plans for free)',
      !env.STRIPE_PRO_PRICE_ID && 'STRIPE_PRO_PRICE_ID is required',
      allowInsecureWebhooks && 'ALLOW_INSECURE_WEBHOOKS must not be set',
    ].filter(Boolean);
    if (problems.length > 0) throw new Error(`Refusing to start: ${problems.join('; ')}`);
  }

  return {
    port,
    host: env.HOST ?? '127.0.0.1',
    appUrl,
    databaseUrl: env.DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:5433/saas',
    from: email.from,
    smtp: email.smtp,
    stripe,
    proPriceId: env.STRIPE_PRO_PRICE_ID ?? 'price_dev_pro',
    allowInsecureWebhooks,
  };
}
