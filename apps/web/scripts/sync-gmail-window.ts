import './load-env';
import { syncGmailForOwner } from '@/lib/gmail-sync';

const query = process.argv[2];
const checkOnly = process.argv.includes('--check');

async function main(): Promise<void> {
  if (checkOnly) {
    console.log('syncGmailForOwner loaded:', typeof syncGmailForOwner === 'function');
    return;
  }
  if (!query) {
    console.error('Usage: tsx scripts/sync-gmail-window.ts "<gmail query>"');
    process.exit(1);
  }

  console.log('Syncing with query:', query);
  const summary = await syncGmailForOwner({ queryOverride: query, ignoreHistory: true });
  console.log('Sync summary:', JSON.stringify(summary));
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
