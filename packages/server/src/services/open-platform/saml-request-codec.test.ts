import { deflateRawSync, deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { HTTPException } from 'hono/http-exception';
import { SAML_REQUEST_MAX_XML_BYTES } from '@zenith/shared/open-platform';
import { decodeSamlRequest } from './saml-request-codec';

const SAMPLE_XML = '<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="req-1" Version="2.0"/>';

function expectBadRequest(fn: () => unknown) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(HTTPException);
    expect((err as HTTPException).status).toBe(400);
    return;
  }
  throw new Error('expected HTTPException(400)');
}

describe('SAML 请求解码边界', () => {
  it('支持 HTTP-POST 明文 Base64 与 HTTP-Redirect deflate 解压', () => {
    const plain = Buffer.from(SAMPLE_XML, 'utf8').toString('base64');
    expect(decodeSamlRequest(plain, false)).toBe(SAMPLE_XML);
    expect(decodeSamlRequest(Buffer.from(deflateRawSync(Buffer.from(SAMPLE_XML))).toString('base64'), true)).toBe(
      SAMPLE_XML,
    );
    expect(decodeSamlRequest(Buffer.from(deflateSync(Buffer.from(SAMPLE_XML))).toString('base64'), true)).toBe(
      SAMPLE_XML,
    );
    expect(decodeSamlRequest(plain, true)).toBe(SAMPLE_XML);
  });

  it('拒绝超长编码与超长明文 XML', () => {
    expectBadRequest(() => decodeSamlRequest('A'.repeat(200 * 1024), false));
    const oversizedXml = Buffer.from('x'.repeat(SAML_REQUEST_MAX_XML_BYTES + 1024), 'utf8').toString('base64');
    expectBadRequest(() => decodeSamlRequest(oversizedXml, false));
  });

  it('拒绝解压后超过上限的压缩炸弹', () => {
    const compressed = deflateRawSync(Buffer.alloc(SAML_REQUEST_MAX_XML_BYTES + 1024, 0x20)).toString('base64');
    expectBadRequest(() => decodeSamlRequest(compressed, true));
  });
});
