import { describe, expect, it } from 'vitest';
import { isPrivateIp, validateUrl } from '../../src/pipeline/fetch';
import { HttpError } from '../../src/errors';

describe('isPrivateIp', () => {
  it('приватные IPv4', () => {
    for (const ip of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.1', '192.168.1.1', '0.0.0.0', '100.64.0.1', '224.0.0.1']) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
  });
  it('публичные IPv4', () => {
    for (const ip of ['8.8.8.8', '172.15.0.1', '172.32.0.1', '1.1.1.1']) {
      expect(isPrivateIp(ip), ip).toBe(false);
    }
  });
  it('IPv6', () => {
    expect(isPrivateIp('::1')).toBe(true);
    expect(isPrivateIp('::')).toBe(true);
    expect(isPrivateIp('fd00::1')).toBe(true);
    expect(isPrivateIp('fe80::1')).toBe(true);
    expect(isPrivateIp('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateIp('::ffff:8.8.8.8')).toBe(false);
    expect(isPrivateIp('2606:4700:4700::1111')).toBe(false);
  });
});

describe('validateUrl', () => {
  it('отклоняет мусор и не-http(s) схемы', async () => {
    await expect(validateUrl('not-a-url')).rejects.toThrow(HttpError);
    await expect(validateUrl('ftp://example.com/')).rejects.toThrow(HttpError);
    await expect(validateUrl('file:///etc/passwd')).rejects.toThrow(HttpError);
    await expect(validateUrl('javascript:alert(1)')).rejects.toThrow(HttpError);
  });

  it('блокирует localhost и приватные IP (SSRF)', async () => {
    for (const u of [
      'http://127.0.0.1/',
      'http://localhost/',
      'http://foo.localhost/',
      'http://10.0.0.1/',
      'http://192.168.0.1/',
      'http://169.254.169.254/latest/meta-data',
      'http://[::1]/',
      'http://foo.local/',
    ]) {
      const err = await validateUrl(u).catch((e) => e);
      expect(err, u).toBeInstanceOf(HttpError);
      expect((err as HttpError).statusCode, u).toBe(400);
    }
  });

  it('пропускает приватные адреса при allowPrivate (для тестов)', async () => {
    const url = await validateUrl('http://127.0.0.1:8080/x', true);
    expect(url.hostname).toBe('127.0.0.1');
  });
});
