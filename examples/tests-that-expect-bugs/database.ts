// run.ts makes a new database for every run and passes its address in DATABASE_URL.
import pg from 'pg';

export const connect = async () => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  return client;
};

// Without connectionTimeoutMillis, a request for a connection waits without end when all are in use.
export const createPool = () =>
  new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10, connectionTimeoutMillis: 1000 });
