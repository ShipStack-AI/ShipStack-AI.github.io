import type { Jobs } from '@shipstack-ai/jobs';
import type { Webhooks } from '@shipstack-ai/webhooks';

type Parts = { jobs: Jobs; webhooks: Webhooks };
type Ids = { messageId: string; endpointId: string };

// The ids are not checked against a tenant here. Do that before.
export async function deliverAgain({ jobs, webhooks }: Parts, ids: Ids) {
  const [last] = await webhooks.listAttempts({ ...ids, limit: 1 });
  if (last?.status === 'success' || last?.nextAttemptAt) return 'nothing to do';

  // Keep the last attempt number: keys of earlier retries are used up.
  const payload = { ...ids, attempt: last?.attempt ?? 1 };
  const idempotencyKey = last
    ? `again:${last.id}`
    : `${ids.messageId}:${ids.endpointId}:1`;
  await jobs.enqueue('webhooks.deliver', payload, { idempotencyKey });
  return 'queued';
}
