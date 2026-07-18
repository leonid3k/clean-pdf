import { describe, expect, it } from 'vitest';
import { createDb } from '../../src/db';
import { keyHash } from '../../src/auth';

describe('db (in-memory)', () => {
  it('создание, получение, отзыв и счётчик ключей', () => {
    const db = createDb(':memory:');
    const key = db.createKey('user@example.com');
    expect(key).toMatch(/^[0-9a-f-]{36}$/);

    const row = db.getKey(key);
    expect(row?.email).toBe('user@example.com');
    expect(row?.status).toBe('active');
    expect(row?.uses).toBe(0);

    db.incrementUses(key);
    db.incrementUses(key);
    expect(db.getKey(key)?.uses).toBe(2);

    expect(db.revokeKey(key)).toBe(true);
    expect(db.getKey(key)?.status).toBe('revoked');
    expect(db.revokeKey('nonexistent')).toBe(false);

    expect(db.listKeys().length).toBe(1);
    db.close();
  });
});

describe('keyHash', () => {
  it('стабильный 8-символьный хэш', () => {
    expect(keyHash('test-key')).toHaveLength(8);
    expect(keyHash('test-key')).toBe(keyHash('test-key'));
    expect(keyHash('test-key')).not.toBe(keyHash('other-key'));
  });
});
