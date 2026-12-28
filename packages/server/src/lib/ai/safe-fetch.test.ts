import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertUserAiBaseUrlSafe } from './outbound';
import { ensureAiSafeFetchInstalled, runWithAiOutboundPolicy } from './safe-fetch';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('AI 出站安全 fetch', () => {
  it('严格模式拒绝回环/私网地址且不触发底层 fetch', async () => {
    const nativeFetch = vi.fn();
    globalThis.fetch = nativeFetch as unknown as typeof fetch;
    ensureAiSafeFetchInstalled();

    await expect(
      runWithAiOutboundPolicy([], () => fetch('http://127.0.0.1:19090/chat/completions')),
    ).rejects.toMatchObject({ status: 400 });
    await expect(runWithAiOutboundPolicy([], () => fetch('http://10.0.0.8/v1/chat/completions'))).rejects.toMatchObject(
      { status: 400 },
    );
    expect(nativeFetch).not.toHaveBeenCalled();
  });

  it('显式白名单内的地址放行，并强制禁止重定向与注入安全 dispatcher', async () => {
    const nativeFetch = vi.fn(async () => new Response('ok', { status: 200 }));
    globalThis.fetch = nativeFetch as unknown as typeof fetch;
    ensureAiSafeFetchInstalled();

    const response = await runWithAiOutboundPolicy(['127.0.0.1'], () =>
      fetch('http://127.0.0.1:19090/chat/completions'),
    );
    expect(response.status).toBe(200);
    expect(nativeFetch).toHaveBeenCalledWith(
      'http://127.0.0.1:19090/chat/completions',
      expect.objectContaining({ redirect: 'error', dispatcher: expect.anything() }),
    );
  });

  it('非 AI 出站作用域保持原始 fetch 行为', async () => {
    const nativeFetch = vi.fn(async () => new Response('ok', { status: 200 }));
    globalThis.fetch = nativeFetch as unknown as typeof fetch;
    ensureAiSafeFetchInstalled();

    await fetch('http://127.0.0.1:19090/health');
    expect(nativeFetch).toHaveBeenCalledWith('http://127.0.0.1:19090/health', undefined);
  });

  it('个人 AI 配置的 baseUrl 始终按严格策略校验', async () => {
    await expect(assertUserAiBaseUrlSafe('http://127.0.0.1:11434/v1')).rejects.toMatchObject({ status: 400 });
    await expect(assertUserAiBaseUrlSafe('http://169.254.169.254/latest/meta-data')).rejects.toMatchObject({
      status: 400,
    });
    await expect(assertUserAiBaseUrlSafe('http://1.1.1.1/v1')).resolves.toBeUndefined();
    await expect(assertUserAiBaseUrlSafe(null)).resolves.toBeUndefined();
  });
});
