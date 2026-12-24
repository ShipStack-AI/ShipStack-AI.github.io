import type { ClientBase } from 'pg';

export async function getPlan(client: ClientBase, customer: string): Promise<string | undefined> {
  // With named columns, the result keeps its shape when a column is added.
  const { rows } = await client.query({
    name: 'get-plan',
    text: 'select customer, plan from subscriptions where customer = $1',
    values: [customer],
  });
  return rows[0]?.plan;
}
