import { describe, expect, it } from 'vitest';
import { gunzipSync } from 'node:zlib';
import { createOpenApiDocCache, getCachedOpenApiDoc, setCachedOpenApiDoc } from './openapi-doc-cache';

describe('OpenAPI cache ownership', () => {
  it('keeps independent route sets and compressed bytes without resetting another app', () => {
    const identity = createOpenApiDocCache();
    const payment = createOpenApiDocCache();
    identity.set('{"identity":true}');
    payment.set('{"payment":true}');
    expect(identity.get()?.json).toBe('{"identity":true}');
    expect(gunzipSync(payment.get()!.gzip).toString()).toBe('{"payment":true}');
    expect(getCachedOpenApiDoc()).toBeNull();
  });
  it('preserves the production warmup cache and precompressed data', () => {
    const bytes = new Uint8Array([1, 2]);
    setCachedOpenApiDoc('production', bytes);
    expect(getCachedOpenApiDoc()).toEqual({ json: 'production', gzip: bytes });
    const domain = createOpenApiDocCache();
    expect(domain.get()).toBeNull();
  });
  it('waits for in-flight warmup instead of generating synchronously on the request thread', async () => {
    const cache = createOpenApiDocCache();
    let resolve!: (doc: { json: string; gzip: Uint8Array } | null) => void;
    cache.setPending(new Promise((r) => (resolve = r)));
    const pendingWait = cache.waitForReady(1000);
    resolve({ json: '{"ready":true}', gzip: new Uint8Array([1]) });
    expect((await pendingWait)?.json).toBe('{"ready":true}');
  });
  it('returns null when no warmup was registered or it times out', async () => {
    const cache = createOpenApiDocCache();
    expect(await cache.waitForReady(10)).toBeNull();
    let never!: (doc: null) => void;
    cache.setPending(new Promise((r) => (never = r)));
    try {
      expect(await cache.waitForReady(10)).toBeNull();
    } finally {
      never(null);
    }
  });
});
