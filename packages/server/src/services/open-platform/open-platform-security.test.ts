import { describe, expect, it } from 'vitest';
import { isSafeOAuthRedirectUri } from '@zenith/shared/identity';
import {
  createDeveloperOAuth2ClientSchema,
  hasSensitiveOpenPlatformScopes,
  isSafeBackchannelLogoutUri,
  updateOAuth2ClientSchema,
} from '@zenith/shared/open-platform';

describe('开放平台安全约束', () => {
  it('拒绝可执行脚本的 OAuth 回调协议', () => {
    expect(isSafeOAuthRedirectUri('javascript:alert(document.domain)//')).toBe(false);
    expect(isSafeOAuthRedirectUri('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(
      createDeveloperOAuth2ClientSchema.safeParse({
        name: 'unsafe',
        redirectUris: ['javascript:alert(1)//'],
        allowedScopes: ['openid'],
        grantTypes: ['authorization_code'],
        isPublic: true,
        signEnabled: false,
        ipAllowlist: [],
        environment: 'sandbox',
      }).success,
    ).toBe(false);
  });

  it('允许 HTTPS、localhost 和原生应用自定义协议', () => {
    expect(isSafeOAuthRedirectUri('https://client.example.com/oauth/callback')).toBe(true);
    expect(isSafeOAuthRedirectUri('http://localhost:5373/oauth/callback')).toBe(true);
    expect(isSafeOAuthRedirectUri('myapp://oauth/callback')).toBe(true);
  });

  it('Back-Channel Logout URL 仅允许公网 HTTPS，拒绝回环、内网与自定义协议', () => {
    expect(isSafeBackchannelLogoutUri('https://client.example.com/oidc/backchannel-logout')).toBe(true);
    expect(isSafeBackchannelLogoutUri('https://8.8.8.8/backchannel')).toBe(true);
    for (const unsafe of [
      'http://client.example.com/backchannel',
      'http://127.0.0.1:3300/backchannel',
      'http://localhost:5373/backchannel',
      'https://localhost/backchannel',
      'https://127.0.0.1/backchannel',
      'https://10.0.0.8/backchannel',
      'https://[::1]/backchannel',
      'https://[::ffff:127.0.0.1]/backchannel',
      'https://user:pass@client.example.com/backchannel',
      'myapp://oauth/backchannel',
      'javascript:alert(1)',
    ]) {
      expect(isSafeBackchannelLogoutUri(unsafe), unsafe).toBe(false);
    }
    const base = {
      name: 'demo',
      allowedScopes: ['openid'],
      grantTypes: ['authorization_code'],
      redirectUris: ['https://client.example.com/callback'],
      isPublic: false,
      signEnabled: false,
      ipAllowlist: [],
      environment: 'sandbox',
    };
    expect(
      createDeveloperOAuth2ClientSchema.safeParse({ ...base, backchannelLogoutUri: 'https://client.example.com/bcl' })
        .success,
    ).toBe(true);
    expect(
      createDeveloperOAuth2ClientSchema.safeParse({ ...base, backchannelLogoutUri: 'https://127.0.0.1/bcl' }).success,
    ).toBe(false);
  });

  it('只有低风险只读 Scope 允许未审核应用使用，敏感与未知 Scope 默认需要审核', () => {
    expect(hasSensitiveOpenPlatformScopes([])).toBe(false);
    expect(hasSensitiveOpenPlatformScopes(['openid', 'cms:read', 'drive:read', 'data:read'])).toBe(false);
    for (const scopes of [
      ['iot:read'],
      ['iot:write'],
      ['cms:write'],
      ['cms:publish'],
      ['drive:write'],
      ['data:write'],
      ['rules:evaluate'],
      ['payment:intent:create'],
      ['custom:new-scope'],
    ]) {
      expect(hasSensitiveOpenPlatformScopes(scopes), scopes.join(',')).toBe(true);
    }
  });

  it('部分更新不会注入创建时默认值', () => {
    expect(updateOAuth2ClientSchema.parse({ status: 'disabled' })).toEqual({ status: 'disabled' });
  });
});
