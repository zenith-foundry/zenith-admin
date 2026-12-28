import { describe, expect, it } from 'vitest';
import { HTTPException } from 'hono/http-exception';
import {
  assertIdentityProviderHttpTarget,
  assertIdentityProviderLdapTarget,
  validateIdentityProviderNetworkTargets,
} from './outbound-policy';

async function expectHttpError(fn: () => Promise<unknown>, status: number) {
  try {
    await fn();
    expect.unreachable('should have thrown');
  } catch (err) {
    expect(err).toBeInstanceOf(HTTPException);
    expect((err as HTTPException).status).toBe(status);
  }
}

describe('企业身份源出站目标校验', () => {
  it('OIDC/SAML HTTP 目标默认拒绝回环、私网与云元数据地址', async () => {
    await expectHttpError(() => assertIdentityProviderHttpTarget('http://127.0.0.1:8080/oidc', 'OIDC Issuer'), 400);
    await expectHttpError(() => assertIdentityProviderHttpTarget('http://10.0.0.8/token', 'OIDC Token 端点'), 400);
    await expectHttpError(
      () => assertIdentityProviderHttpTarget('http://169.254.169.254/latest/meta-data', 'SAML SSO 地址'),
      400,
    );
    await expectHttpError(() => assertIdentityProviderHttpTarget('javascript:alert(1)', 'OIDC 授权端点'), 400);
  });

  it('LDAP 目标仅接受 ldap/ldaps 协议并拒绝私网与内嵌凭据', async () => {
    await expectHttpError(() => assertIdentityProviderLdapTarget('ldap://127.0.0.1:389'), 400);
    await expectHttpError(() => assertIdentityProviderLdapTarget('ldaps://10.0.0.8:636'), 400);
    await expectHttpError(() => assertIdentityProviderLdapTarget('http://ldap.example.com'), 400);
    await expectHttpError(() => assertIdentityProviderLdapTarget('not-a-url'), 400);
    await expectHttpError(() => assertIdentityProviderLdapTarget('ldap://user:pass@ldap.example.com'), 400);
  });

  it('按身份源类型校验对应目标字段', async () => {
    await expectHttpError(
      () =>
        validateIdentityProviderNetworkTargets(
          { type: 'oidc', issuer: 'https://idp.example.com', jwksUri: 'http://127.0.0.1/jwks' },
          'oidc',
        ),
      400,
    );
    await expectHttpError(
      () => validateIdentityProviderNetworkTargets({ type: 'ldap', ldapUrl: 'ldap://10.0.0.8:389' }, 'ldap'),
      400,
    );
    await expect(
      validateIdentityProviderNetworkTargets({ type: 'saml', samlSsoUrl: null }, 'saml'),
    ).resolves.toBeUndefined();
  });
});
