import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { config } from '../../config';

const { applyPushReceipt } = vi.hoisted(() => ({ applyPushReceipt: vi.fn() }));

vi.mock('../../lib/lazy-service', () => ({
  lazyService: () => ({ applyPushReceipt }),
}));

vi.mock('../../lib/logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import pushCallbacksRoutes from './push-callbacks';

function buildApp() {
  const app = new Hono();
  app.route('/api/public/push/callbacks', pushCallbacksRoutes);
  return app;
}

function postCallback(body: unknown, headers: Record<string, string> = {}) {
  return buildApp().request('/api/public/push/callbacks/jpush', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

const previousToken = config.jpushCallbackToken;
const previousProduction = config.isProduction;

beforeEach(() => {
  config.jpushCallbackToken = 'callback-secret';
  config.isProduction = true;
  applyPushReceipt.mockReset();
  applyPushReceipt.mockResolvedValue(false);
});

afterEach(() => {
  config.jpushCallbackToken = previousToken;
  config.isProduction = previousProduction;
});

describe('JPush 回执公开回调', () => {
  it('缺失或错误 token 返回 401 且不写库', async () => {
    const body = { data: { msg_id: 'm-1', type: 'received' } };
    expect((await postCallback(body)).status).toBe(401);
    expect((await postCallback({ ...body, token: 'wrong' })).status).toBe(401);
    expect((await postCallback(body, { 'x-jpush-token': 'wrong' })).status).toBe(401);
    expect(applyPushReceipt).not.toHaveBeenCalled();
  });

  it('生产环境未配置回调密钥时返回 503', async () => {
    config.jpushCallbackToken = '';
    const res = await postCallback({ token: 'any', data: { msg_id: 'm-1' } });
    expect(res.status).toBe(503);
    expect(applyPushReceipt).not.toHaveBeenCalled();
  });

  it('非生产环境未配置密钥时放行便于本地联调', async () => {
    config.jpushCallbackToken = '';
    config.isProduction = false;
    const res = await postCallback({ data: { msg_id: 'm-1' } });
    expect(res.status).toBe(200);
    expect(applyPushReceipt).toHaveBeenCalledTimes(1);
  });

  it('支持请求体 token 与请求头 token，响应不暴露匹配结果', async () => {
    const body = {
      token: 'callback-secret',
      data: [
        { msg_id: 'm-1', type: 'received' },
        { msg_id: 'm-2', type: 'click', itime: 1_700_000_000 },
      ],
    };
    const res = await postCallback(body);
    expect(res.status).toBe(200);
    const payload = (await res.json()) as { data: { received: number; processed: number } };
    expect(applyPushReceipt).toHaveBeenCalledTimes(2);
    expect(payload.data).toEqual({ received: 2, processed: 2 });
    // applyPushReceipt 均返回 false（未匹配），响应 processed 仍为已受理事件数，不泄露匹配情况
    const headerRes = await postCallback({ data: { msg_id: 'm-3' } }, { 'x-jpush-token': 'callback-secret' });
    expect(headerRes.status).toBe(200);
  });

  it('拒绝超量事件数组、超长 msg_id 与越界 itime', async () => {
    const token = 'callback-secret';
    const tooMany = {
      token,
      data: Array.from({ length: 101 }, (_, index) => ({ msg_id: `m-${index}`, type: 'received' })),
    };
    expect((await postCallback(tooMany)).status).toBe(400);
    expect((await postCallback({ token, data: { msg_id: 'x'.repeat(129) } })).status).toBe(400);
    expect((await postCallback({ token, data: { msg_id: 'm-1', itime: -1 } })).status).toBe(400);
    expect((await postCallback({ token, data: { msg_id: 'm-1', itime: 5_000_000_000 } })).status).toBe(400);
    expect(applyPushReceipt).not.toHaveBeenCalled();
  });
});
