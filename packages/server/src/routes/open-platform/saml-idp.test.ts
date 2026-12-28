import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { SAML_REQUEST_MAX_BODY_BYTES } from '@zenith/shared/open-platform';
import samlIdpRoutes from './saml-idp';

describe('SAML IdP 公开入口请求体限制', () => {
  it('POST /sso 与 /slo 超过大小上限直接返回 413', async () => {
    const app = new Hono();
    app.route('/api/saml/idp', samlIdpRoutes);
    const body = `SAMLRequest=${'A'.repeat(SAML_REQUEST_MAX_BODY_BYTES)}`;
    for (const path of ['/api/saml/idp/sso', '/api/saml/idp/slo']) {
      const res = await app.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
      });
      expect(res.status, path).toBe(413);
    }
  });
});
