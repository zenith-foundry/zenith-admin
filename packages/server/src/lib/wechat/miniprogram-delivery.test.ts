import { beforeEach, expect, it, vi } from 'vitest';
import { HTTPException } from 'hono/http-exception';
import { WechatApiError } from './access-token';

const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  moderate: vi.fn(),
  record: vi.fn(),
  settle: vi.fn(),
}));
vi.mock('../../db', () => ({
  db: {
    insert: () => ({ values: () => ({ onConflictDoNothing: () => ({ returning: async () => [{ id: 7 }] }) }) }),
    update: () => ({ set: (change: unknown) => ({ where: () => mocks.record(change) }) }),
    transaction: mocks.settle,
  },
}));
vi.mock('./miniprogram', () => ({ sendSubscribeMessage: mocks.send }));
vi.mock('./miniprogram-content-check', () => ({ requireSafeMiniprogramText: mocks.moderate }));

import { deliverMiniprogramSubscription } from './miniprogram-delivery';

const credential = { id: 1, appId: 'sandbox', appSecret: 'fixture', contentCheckEnabled: true };
const delivery = {
  accountId: 1,
  openid: 'user',
  templateId: 'template',
  tenantId: null,
  dispatchKey: 'notification:regression',
  data: { thing1: { value: '欢迎' } },
};

beforeEach(() => vi.resetAllMocks());

it('blocks the outgoing request when moderation rejects the rendered content', async () => {
  mocks.moderate.mockRejectedValueOnce(new HTTPException(422, { message: '内容未通过检测' }));
  await expect(deliverMiniprogramSubscription(credential, delivery)).rejects.toMatchObject({ status: 422 });
  expect(mocks.moderate).toHaveBeenCalledWith({ ...credential, tenantId: null }, 'user', '欢迎', 2);
  expect(mocks.send).not.toHaveBeenCalled();
  expect(mocks.record).toHaveBeenCalledWith({ status: 'failed', errMsg: '内容未通过检测' });
  expect(mocks.settle).not.toHaveBeenCalled();
});

it('records a WeChat refusal and does not deduct the local authorization estimate', async () => {
  const error = new WechatApiError(43101, 'user refuse to accept the msg');
  mocks.send.mockRejectedValueOnce(error);
  await expect(deliverMiniprogramSubscription(credential, delivery)).rejects.toBe(error);
  expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', errcode: 43101 }));
  expect(mocks.settle).not.toHaveBeenCalled();
});
