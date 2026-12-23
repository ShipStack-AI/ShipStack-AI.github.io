import { billingConfigFromEnv } from '@shipstack-ai/billing';
import { notificationsConfigFromEnv } from '@shipstack-ai/notifications';

export type Config = ReturnType<typeof loadConfig>;

const LOCAL = ['localhost', '127.0.0.1', '::1', '[::1]'];

/**
 * Reads the environment once. Everything must be configured, unless DEV_MODE=true: that turns on
 * emails printed to the console, fake billing with its free upgrade route and a local database,
 * and is refused for anything that is not on this machine. `pnpm dev` and `pnpm local` set it.
 */
export function loadConfig(env: Record<string, string | undefined>) {
  const port = Number(env.PORT ?? 3000);
  const host = env.HOST ?? '127.0.0.1';
  const appUrl = new URL(env.APP_URL ?? `http://localhost:${port}`);
  const dev = env.DEV_MODE === 'true';
  const email = notificationsConfigFromEnv({
    ...env,
    SHIPSTACK_NOTIFICATIONS_FROM: env.SHIPSTACK_NOTIFICATIONS_FROM ?? 'noreply@example.com',
  });
  const stripe = env.STRIPE_SECRET_KEY ? billingConfigFromEnv(env) : undefined;
  const allowInsecureWebhooks = env.ALLOW_INSECURE_WEBHOOKS === 'true';
  const trustedProxyHops = Number(env.TRUSTED_PROXY_HOPS ?? 0);

  const problems = dev
    ? [
        env.NODE_ENV === 'production' && 'DEV_MODE cannot be used with NODE_ENV=production',
        !LOCAL.includes(appUrl.hostname) && 'DEV_MODE needs a localhost APP_URL',
        !LOCAL.includes(host) && 'DEV_MODE needs a loopback HOST',
      ]
    : [
        !env.DATABASE_URL && 'DATABASE_URL is required',
        appUrl.protocol !== 'https:' && 'APP_URL must be https',
        !email.smtp && 'SMTP_HOST is required (the console adapter prints tokens)',
        !stripe && 'STRIPE_SECRET_KEY is required (the fake provider grants plans for free)',
        !env.STRIPE_PRO_PRICE_ID && 'STRIPE_PRO_PRICE_ID is required',
        allowInsecureWebhooks && 'ALLOW_INSECURE_WEBHOOKS needs DEV_MODE',
      ];
  problems.push(
    !(Number.isInteger(trustedProxyHops) && trustedProxyHops >= 0) &&
      'TRUSTED_PROXY_HOPS must be 0 or a positive whole number',
  );
  if (problems.some(Boolean)) {
    const hint = dev ? '' : ' (for local development use `pnpm dev`, which sets DEV_MODE=true)';
    throw new Error(`Refusing to start: ${problems.filter(Boolean).join('; ')}${hint}`);
  }

  return {
    port,
    host,
    appUrl: appUrl.origin,
    databaseUrl: env.DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:5433/saas',
    from: email.from,
    smtp: email.smtp,
    stripe,
    proPriceId: env.STRIPE_PRO_PRICE_ID ?? 'price_dev_pro',
    allowInsecureWebhooks,
    trustedProxyHops,
  };
}
