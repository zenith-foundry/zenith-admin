import { describe, expect, it } from 'vitest';
import { HTTPException } from 'hono/http-exception';
import { assertPushCallbackAuthorized } from './push-callback-auth';

function expectHttpError(fn: () => unknown, status: number) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(HTTPException);
    expect((err as HTTPException).status).toBe(status);
    return;
  }
  throw new Error(`expected HTTPException(${status})`);
}

describe('推送回执回调鉴权', () => {
  it('生产环境未配置密钥时 fail-closed', () => {
    expectHttpError(
      () => assertPushCallbackAuthorized({ expectedToken: '', providedToken: 'any', isProduction: true }),
      503,
    );
  });

  it('非生产环境未配置密钥时允许本地联调', () => {
    expect(() =>
      assertPushCallbackAuthorized({ expectedToken: '', providedToken: undefined, isProduction: false }),
    ).not.toThrow();
  });

  it('配置密钥后必须匹配，缺失或错误返回 401', () => {
    expectHttpError(
      () => assertPushCallbackAuthorized({ expectedToken: 'secret', providedToken: undefined, isProduction: true }),
      401,
    );
    expectHttpError(
      () => assertPushCallbackAuthorized({ expectedToken: 'secret', providedToken: 'wrong', isProduction: true }),
      401,
    );
    expectHttpError(
      () =>
        assertPushCallbackAuthorized({
          expectedToken: 'secret',
          providedToken: 'secret-longer',
          isProduction: true,
        }),
      401,
    );
    expect(() =>
      assertPushCallbackAuthorized({ expectedToken: ' secret ', providedToken: 'secret', isProduction: true }),
    ).not.toThrow();
  });
});
