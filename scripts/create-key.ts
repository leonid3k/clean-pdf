#!/usr/bin/env tsx
/**
 * CLI управления API-ключами.
 *
 * Использование:
 *   npm run key:create -- --email user@example.com
 *   npm run key:revoke -- --key <uuid>
 *   npm run key:list
 */
import { createDb } from '../src/db';
import { config } from '../src/config';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const command = process.argv[2];
const db = createDb(config.databasePath);

try {
  switch (command) {
    case 'create': {
      const email = arg('email');
      if (!email || !email.includes('@')) {
        console.error('Укажите email: npm run key:create -- --email user@example.com');
        process.exit(1);
      }
      const key = db.createKey(email);
      console.log(key);
      break;
    }
    case 'revoke': {
      const key = arg('key');
      if (!key) {
        console.error('Укажите ключ: npm run key:revoke -- --key <uuid>');
        process.exit(1);
      }
      const ok = db.revokeKey(key);
      console.log(ok ? 'revoked' : 'ключ не найден');
      process.exit(ok ? 0 : 1);
      break;
    }
    case 'list': {
      const rows = db.listKeys();
      if (rows.length === 0) {
        console.log('ключей нет');
        break;
      }
      for (const r of rows) {
        console.log(`${r.key}\t${r.email}\t${r.status}\tuses=${r.uses}\t${r.created_at}`);
      }
      break;
    }
    default:
      console.error('Команды: create --email <email> | revoke --key <key> | list');
      process.exit(1);
  }
} finally {
  db.close();
}
