#!/usr/bin/env bun
/** Production server: API + Vite static, sqlite on FUNDLY_SQLITE. */

import { feature } from 'bun:bundle';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { APP_VERSION } from '../src/lib/version.ts';
import { createApi, defaultSqlitePath } from './app.ts';

async function runHealthcheck(): Promise<number> {
  const port = Number(process.env.PORT ?? process.env.FUNDLY_API_PORT ?? 8080);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/live`, {
      redirect: 'error',
      headers: { Host: 'fundly.hexly.ai', 'X-Forwarded-Proto': 'https' },
    });
    return res.ok ? 0 : 1;
  } catch {
    return 1;
  }
}

async function runInitDb(targetPath?: string): Promise<void> {
  const { DEFAULT_DB_PATH, initSchema, openDb } = await import('../../../src/db/repo.ts');
  const { logger } = await import('../../../src/utils/logger.ts');
  const dbPath = targetPath ?? process.env.FUNDLY_SQLITE ?? DEFAULT_DB_PATH;
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = openDb(dbPath);
  initSchema(db);
  logger.info('database ready', { path: dbPath });
  db.close();
}

const mode = process.argv[2];
if (mode === '--version') {
  console.log(APP_VERSION);
  process.exit(0);
}
if (mode === '--healthcheck') {
  process.exit(await runHealthcheck());
}
if (mode === '--init-db') {
  await runInitDb(process.argv[3]);
  process.exit(0);
}
if (mode === '--backup') {
  await import('../../../scripts/backup.ts');
  process.exit(process.exitCode ?? 0);
}

const PORT = Number(process.env.PORT ?? process.env.FUNDLY_API_PORT ?? 8080);
const SQLITE_PATH = defaultSqlitePath();
const STATIC_DIR = resolve(
  process.env.FUNDLY_STATIC_DIR ??
    (feature('FUNDLY_AOT') ? '/app/static' : resolve(import.meta.dirname, '../static')),
);
const app = createApi(SQLITE_PATH, {
  staticDir: STATIC_DIR,
  component: process.env.FUNDLY_LIVE_COMPONENT ?? 'railway',
});

Bun.serve({
  port: PORT,
  hostname: '0.0.0.0',
  fetch: app.fetch,
});

console.log(`fundly serve :${PORT} sqlite=${SQLITE_PATH} static=${STATIC_DIR}`);
