import type { ClientBase } from 'pg';

export async function getPlan(client: ClientBase, customer: string): Promise<string | undefined> {
  // A query with a name becomes a prepared statement that stays on the connection.
  const { rows } = await client.query({
    name: 'get-plan',
    text: 'select * from subscriptions where customer = $1',
    values: [customer],
  });
  return rows[0]?.plan;
}
