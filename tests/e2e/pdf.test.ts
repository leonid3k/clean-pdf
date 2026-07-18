import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractText } from 'unpdf';
import { buildServer } from '../../src/server';
import { createDb, type Db } from '../../src/db';
import { closeBrowser } from '../../src/pipeline/render';

// 1x1 PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const ARTICLE_HTML = readFileSync(join(__dirname, '..', 'fixtures', 'e2e-article.html'), 'utf8');

let fixtureServer: Server;
let fixtureBase: string;
let db: Db;
let apiKey: string;
let app: Awaited<ReturnType<typeof buildServer>>;
let baseUrl: string;

beforeAll(async () => {
  // Локальный сервер с фикстурой-статьёй
  fixtureServer = createServer((req, res) => {
    if (req.url === '/img.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(PNG);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(ARTICLE_HTML);
  });
  await new Promise<void>((r) => fixtureServer.listen(0, '127.0.0.1', r));
  fixtureBase = `http://127.0.0.1:${(fixtureServer.address() as AddressInfo).port}`;

  db = createDb(':memory:');
  apiKey = db.createKey('e2e@example.com');
  app = await buildServer({
    db,
    cfg: {
      allowPrivateUrls: true,
      adminSecret: 'e2e-secret',
      rateLimitPerMin: 1000,
      commentsWaitMs: 3000,
    },
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
}, 60_000);

afterAll(async () => {
  await app.close();
  await closeBrowser();
  db.close();
  fixtureServer.close();
});

async function pdf(path: string, key: string | null = apiKey): Promise<Response> {
  const headers: Record<string, string> = {};
  if (key) headers.Authorization = `Bearer ${key}`;
  return fetch(`${baseUrl}/pdf${path}`, { headers });
}

async function pdfText(res: Response): Promise<string> {
  const buf = Buffer.from(await res.arrayBuffer());
  const { text } = await extractText(new Uint8Array(buf), { mergePages: true });
  return text;
}

describe('e2e: сервисные эндпоинты', () => {
  it('GET / отдаёт веб-UI', async () => {
    const res = await fetch(`${baseUrl}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const body = await res.text();
    expect(body).toContain('Clean PDF');
    expect(body).toContain('Скачать PDF');
  });

  it('GET /health', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('GET /metrics отдаёт prom-метрики', async () => {
    const res = await fetch(`${baseUrl}/metrics`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('cleanpdf_http_requests_total');
  });

  it('POST /keys: 403 без секрета, 201 с секретом', async () => {
    const bad = await fetch(`${baseUrl}/keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': 'wrong' },
      body: JSON.stringify({ email: 'a@b.c' }),
    });
    expect(bad.status).toBe(403);

    const good = await fetch(`${baseUrl}/keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': 'e2e-secret' },
      body: JSON.stringify({ email: 'a@b.c' }),
    });
    expect(good.status).toBe(201);
    const body = await good.json();
    expect(body.key).toMatch(/^[0-9a-f-]{36}$/);
    // ключ рабочий
    expect(db.getKey(body.key)?.status).toBe('active');
  });
});

describe('e2e: /pdf', () => {
  it('401 без ключа и с неверным ключом', async () => {
    expect((await pdf(`?url=${fixtureBase}/article`, null)).status).toBe(401);
    expect((await pdf(`?url=${fixtureBase}/article`, 'wrong-key')).status).toBe(401);
  });

  it('400 на невалидные параметры', async () => {
    expect((await pdf('?url=not-a-url')).status).toBe(400);
    expect((await pdf(`?url=${fixtureBase}/x&theme=blue`)).status).toBe(400);
    expect((await pdf(`?url=${fixtureBase}/x&format=B5`)).status).toBe(400);
    expect((await pdf(`?url=${fixtureBase}/x&comments=maybe`)).status).toBe(400);
    expect((await pdf(`?url=${fixtureBase}/x&comments_limit=-1`)).status).toBe(400);
    expect((await pdf('')).status).toBe(400);
  });

  it('полный цикл: валидный PDF со статьёй, оглавлением и комментариями', { timeout: 120_000 }, async () => {
    const res = await pdf(`?url=${encodeURIComponent(fixtureBase + '/article')}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    const disposition = res.headers.get('content-disposition') ?? '';
    expect(disposition).toContain('attachment');
    expect(disposition).toContain('deep-dive-into-fixture-engineering.pdf');

    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');

    const { text } = await extractText(new Uint8Array(buf), { mergePages: true });
    // статья
    expect(text).toContain('Deep Dive Into Fixture Engineering');
    expect(text).toContain('uniquely identifiable sentence about fixture craft');
    // оглавление (в статье 4 заголовка h2)
    expect(text).toContain('Содержание');
    // комментарии: 3 настоящих (пингбэк отфильтрован)
    expect(text).toContain('Комментарии (3)');
    expect(text).toContain('Root Rachel');
    expect(text).toContain('Nested Nick');
    expect(text).toContain('Second Sally');
    expect(text).not.toContain('Pingback');
    // мусор не попал: навигация и «похожие статьи» остались за бортом
    expect(text).not.toContain('Related');
  });

  it('comments=off — без секции комментариев', { timeout: 120_000 }, async () => {
    const res = await pdf(`?url=${encodeURIComponent(fixtureBase + '/article')}&comments=off`);
    expect(res.status).toBe(200);
    const text = await pdfText(res);
    expect(text).toContain('Deep Dive Into Fixture Engineering');
    expect(text).not.toContain('Комментарии');
    expect(text).not.toContain('Root Rachel');
  });

  it('comments_limit=1 — один корневой + его ответы', { timeout: 120_000 }, async () => {
    const res = await pdf(`?url=${encodeURIComponent(fixtureBase + '/article')}&comments_limit=1`);
    expect(res.status).toBe(200);
    const text = await pdfText(res);
    expect(text).toContain('Комментарии (2)'); // Rachel + вложенный Nick
    expect(text).toContain('Root Rachel');
    expect(text).toContain('Nested Nick');
    expect(text).not.toContain('Second Sally');
  });

  it('format=Letter меняет MediaBox', { timeout: 120_000 }, async () => {
    const res = await pdf(`?url=${encodeURIComponent(fixtureBase + '/article')}&format=Letter&comments=off`);
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.includes(Buffer.from('/MediaBox [0 0 612 792]'))).toBe(true);
  });

  it('422, если контент извлечь нельзя (404 на источнике)', { timeout: 60_000 }, async () => {
    // fixture-сервер отдаёт HTML на любой путь, поэтому эмулируем пустую страницу через data-неподходящий контент
    const emptyServer = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html><body><p>hi</p></body></html>');
    });
    await new Promise<void>((r) => emptyServer.listen(0, '127.0.0.1', r));
    const emptyBase = `http://127.0.0.1:${(emptyServer.address() as AddressInfo).port}`;
    try {
      const res = await pdf(`?url=${emptyBase}/empty`);
      expect(res.status).toBe(422);
    } finally {
      emptyServer.close();
    }
  });
});

describe('e2e: SSRF и rate limit (отдельные инстансы)', () => {
  it('приватные URL запрещены при allowPrivateUrls=false', async () => {
    const db2 = createDb(':memory:');
    const key2 = db2.createKey('ssrf@example.com');
    const app2 = await buildServer({ db: db2, cfg: { allowPrivateUrls: false, adminSecret: 'x' } });
    await app2.listen({ port: 0, host: '127.0.0.1' });
    const base2 = `http://127.0.0.1:${(app2.server.address() as AddressInfo).port}`;
    try {
      const res = await fetch(`${base2}/pdf?url=${encodeURIComponent('http://127.0.0.1:1/')}`, {
        headers: { Authorization: `Bearer ${key2}` },
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toContain('private');
    } finally {
      await app2.close();
      db2.close();
    }
  });

  it('429 после превышения лимита запросов', async () => {
    const db3 = createDb(':memory:');
    const key3 = db3.createKey('rl@example.com');
    const app3 = await buildServer({
      db: db3,
      cfg: { allowPrivateUrls: true, adminSecret: 'x', rateLimitPerMin: 2 },
    });
    await app3.listen({ port: 0, host: '127.0.0.1' });
    const base3 = `http://127.0.0.1:${(app3.server.address() as AddressInfo).port}`;
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 3; i++) {
        // 400-е тоже считаются лимитом — это нормально для теста
        const res = await fetch(`${base3}/pdf?url=bad`, {
          headers: { Authorization: `Bearer ${key3}` },
        });
        statuses.push(res.status);
      }
      expect(statuses).toEqual([400, 400, 429]);
    } finally {
      await app3.close();
      db3.close();
    }
  });
});
