import './load-env';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from 'pg';

const dryRun = process.argv.includes('--dry-run');
const tables = ['application_events', 'ingestion_logs', 'applications', 'companies'];

async function countRows(client: Client): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of tables) {
    const result = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
    counts[table] = result.rows[0].n;
  }
  return counts;
}

async function main(): Promise<void> {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    console.log('Current row counts:', JSON.stringify(await countRows(client)));

    if (dryRun) {
      console.log('Dry run: no rows deleted.');
      return;
    }

    const backupDir = path.join(os.tmpdir(), 'opencode');
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(backupDir, `job-tracker-backup-${stamp}.json`);

    const backup: Record<string, unknown[]> = {};
    for (const table of tables) {
      const result = await client.query(`SELECT * FROM ${table}`);
      backup[table] = result.rows;
    }
    fs.writeFileSync(backupPath, JSON.stringify(backup, null, 2), 'utf8');
    console.log('Backup written to', backupPath);

    await client.query('BEGIN');
    try {
      await client.query('DELETE FROM application_events');
      await client.query('DELETE FROM ingestion_logs');
      await client.query('DELETE FROM applications');
      await client.query('DELETE FROM companies');
      await client.query(
        'UPDATE owner_settings SET gmail_history_id = NULL, last_synced_at = NULL'
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }

    console.log('After row counts:', JSON.stringify(await countRows(client)));
    console.log('Reset complete.');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
