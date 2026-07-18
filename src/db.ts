import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export interface ApiKeyRow {
  key: string;
  email: string;
  status: 'active' | 'revoked';
  created_at: string;
  uses: number;
}

export function createDb(path: string) {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS api_keys (
      key TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      uses INTEGER NOT NULL DEFAULT 0
    )
  `);

  return {
    createKey(email: string): string {
      const key = randomUUID();
      db.prepare('INSERT INTO api_keys (key, email) VALUES (?, ?)').run(key, email);
      return key;
    },

    getKey(key: string): ApiKeyRow | undefined {
      return db.prepare('SELECT * FROM api_keys WHERE key = ?').get(key) as ApiKeyRow | undefined;
    },

    revokeKey(key: string): boolean {
      const res = db.prepare("UPDATE api_keys SET status = 'revoked' WHERE key = ?").run(key);
      return res.changes > 0;
    },

    listKeys(): ApiKeyRow[] {
      return db.prepare('SELECT * FROM api_keys ORDER BY created_at DESC').all() as ApiKeyRow[];
    },

    incrementUses(key: string): void {
      db.prepare('UPDATE api_keys SET uses = uses + 1 WHERE key = ?').run(key);
    },

    close(): void {
      db.close();
    },
  };
}

export type Db = ReturnType<typeof createDb>;
