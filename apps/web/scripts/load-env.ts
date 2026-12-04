import fs from 'node:fs';
import path from 'node:path';

function loadEnvFile(filePath: string): void {
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

const candidates = [
  path.resolve(process.cwd(), '.env.local'),
  path.resolve(process.cwd(), 'apps/web/.env.local'),
  path.resolve(process.cwd(), '..', '.env.local'),
];

for (const candidate of candidates) {
  if (fs.existsSync(candidate)) {
    loadEnvFile(candidate);
    break;
  }
}

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL was not found in .env.local');
}
