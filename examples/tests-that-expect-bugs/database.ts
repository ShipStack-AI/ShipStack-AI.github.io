// run.ts makes a new database for every run and passes its address in DATABASE_URL.
import pg from 'pg';

export const connect = async () => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  return client;
};

export const createPool = () => new pg.Pool({ connectionString: process.env.DATABASE_URL });
