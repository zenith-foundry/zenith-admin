/**
 * SAML AuthnRequest / LogoutRequest 解码（公开协议入口的输入边界）。
 *
 * HTTP-POST 绑定：base64(明文 XML)；HTTP-Redirect 绑定：base64(deflateRaw/deflate)。
 * 所有输入与解压输出均有大小上限，避免匿名端点被超大报文或压缩炸弹耗尽资源。
 */
import { inflateRawSync, inflateSync } from 'node:zlib';
import { HTTPException } from 'hono/http-exception';
import { SAML_REQUEST_MAX_ENCODED_LENGTH, SAML_REQUEST_MAX_XML_BYTES } from '@zenith/shared/open-platform';

function inflateWithLimit(inflate: typeof inflateRawSync, buf: Buffer): string | null {
  try {
    return inflate(buf, { maxOutputLength: SAML_REQUEST_MAX_XML_BYTES }).toString('utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') {
      throw new HTTPException(400, { message: 'SAMLRequest 解压后超过大小限制' });
    }
    return null;
  }
}

export function decodeSamlRequest(raw: string, redirectBinding: boolean): string {
  if (!raw) throw new HTTPException(400, { message: 'SAMLRequest 不能为空' });
  if (raw.length > SAML_REQUEST_MAX_ENCODED_LENGTH) {
    throw new HTTPException(400, { message: 'SAMLRequest 编码长度超过限制' });
  }
  const buf = Buffer.from(raw, 'base64');
  if (buf.length === 0) throw new HTTPException(400, { message: 'SAMLRequest 不能为空' });

  let xml: string;
  if (!redirectBinding) {
    xml = buf.toString('utf8');
  } else {
    const inflated = inflateWithLimit(inflateRawSync, buf) ?? inflateWithLimit(inflateSync, buf);
    // 兼容未压缩的明文 Base64（仍受编码长度与下方 XML 字节上限约束）
    xml = inflated ?? buf.toString('utf8');
  }
  if (Buffer.byteLength(xml, 'utf8') > SAML_REQUEST_MAX_XML_BYTES) {
    throw new HTTPException(400, { message: 'SAMLRequest 内容超过大小限制' });
  }
  return xml;
}
