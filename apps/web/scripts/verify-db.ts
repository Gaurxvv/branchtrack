import './load-env';
import { Client } from 'pg';

async function main(): Promise<void> {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const apps = await client.query<{ n: number }>('SELECT count(*)::int AS n FROM applications');
    const companies = await client.query<{ n: number }>('SELECT count(*)::int AS n FROM companies');
    const logs = await client.query<{ status: string; n: number }>(
      'SELECT status, count(*)::int AS n FROM ingestion_logs GROUP BY status ORDER BY status'
    );
    const review = await client.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM applications WHERE needs_review = true'
    );
    const sources = await client.query<{ source: string; n: number }>(
      'SELECT source, count(*)::int AS n FROM applications GROUP BY source ORDER BY n DESC'
    );
    const settings = await client.query<{
      gmail_history_id: string | null;
      last_synced_at: Date | null;
      gmail_token_invalid: boolean;
    }>(
      'SELECT gmail_history_id, last_synced_at, gmail_token_invalid FROM owner_settings WHERE id = 1'
    );

    console.log('Applications:', apps.rows[0].n);
    console.log('Companies:', companies.rows[0].n);
    console.log('Needs review:', review.rows[0].n);
    console.log('Ingestion logs:', JSON.stringify(logs.rows));
    console.log('Sources:', JSON.stringify(sources.rows));
    console.log('Owner settings:', JSON.stringify(settings.rows[0] ?? null));
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
