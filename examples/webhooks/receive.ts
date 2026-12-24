import { verify } from '@shipstack-ai/webhooks';

type Save = (id: string, payload: unknown) => Promise<boolean>;

export async function receive(request: Request, secrets: string[], saveOnce: Save) {
  // Pass the request on unread: the signature covers the exact bytes of the body.
  // Throws webhooks/invalid_signature if no secret matches or the message is too old.
  const { id, payload } = await verify(request, secrets);

  // The same message can arrive twice, with the same id. Store the id with a unique key.
  const isNew = await saveOnce(id, payload);
  return isNew ? 'accepted' : 'seen before';
}
