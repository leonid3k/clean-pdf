import type { FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import type { Db } from './db';

/** Первые 8 символов sha256 ключа — для логов без персональных данных. */
export function keyHash(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 8);
}

declare module 'fastify' {
  interface FastifyRequest {
    apiKey?: string;
  }
}

/** preHandler: проверка Bearer-ключа по SQLite. */
export function makeAuthHook(db: Db) {
  return async function authHook(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    const header = req.headers.authorization;
    const key = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    if (!key) {
      await reply.code(401).send({ error: 'missing API key' });
      return;
    }
    const row = db.getKey(key);
    if (!row || row.status !== 'active') {
      await reply.code(401).send({ error: 'invalid API key' });
      return;
    }
    db.incrementUses(key);
    req.apiKey = key;
  };
}
