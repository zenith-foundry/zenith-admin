import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';

const receive = vi.hoisted(() => vi.fn(async () => ({ status: 200, body: 'success' })));
vi.mock('../../services/miniprogram/miniprogram-callback.service', () => ({
  receiveMiniprogramCallback: receive,
}));

it('passes the original JSON to the callback service after HTTP logging reads it', async () => {
  const { default: callbackRoutes } = await import('./miniprogram-callback');
  const app = new Hono();
  app.use('*', async (c, next) => {
    await c.req.json();
    await next();
  });
  app.route('/', callbackRoutes);

  const body = '{ "MsgType": "text", "Content": "sandbox regression" }';
  const res = await app.request('/1', {
    method: 'POST',
    body,
    headers: { 'Content-Type': 'application/json' },
  });
  expect(res.status).toBe(200);
  expect(await res.text()).toBe('success');
  expect(receive).toHaveBeenCalledWith(1, {}, body);
});
