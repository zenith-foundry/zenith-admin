import net from 'node:net';
import tls from 'node:tls';
import { HTTPException } from 'hono/http-exception';
import { isHttpUrl } from '@zenith/shared/core';
import { config } from '../../../config';
import { assertSafeOutboundHost, assertSafeOutboundUrl, createSafeOutboundLookup } from '../../../lib/outbound-url';

/** 企业身份源出站私网/回环允许清单（环境变量显式配置，默认空）。 */
export function identityProviderOutboundAllowlist(): string[] {
  return config.identityProviderOutboundAllowlist ?? [];
}

/** 校验身份源 HTTP(S) 目标地址语法与私网策略；实际请求由 httpRequest 再次固定解析结果。 */
export async function assertIdentityProviderHttpTarget(url: string, label: string): Promise<void> {
  if (!isHttpUrl(url.trim())) {
    throw new HTTPException(400, { message: `${label} 必须是有效的 http(s) 地址` });
  }
  await assertSafeOutboundUrl(url.trim(), identityProviderOutboundAllowlist());
}

/** 校验 LDAP/AD 目标地址协议、主机名与私网策略，返回规范化后的原始 URL 与主机名。 */
export async function assertIdentityProviderLdapTarget(rawUrl: string): Promise<{ url: string; host: string }> {
  const url = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new HTTPException(400, { message: 'LDAP 地址格式无效' });
  }
  if (parsed.protocol !== 'ldap:' && parsed.protocol !== 'ldaps:') {
    throw new HTTPException(400, { message: 'LDAP 地址仅支持 ldap:// 或 ldaps://' });
  }
  if (!parsed.hostname) {
    throw new HTTPException(400, { message: 'LDAP 地址缺少主机名' });
  }
  if (parsed.username || parsed.password) {
    throw new HTTPException(400, { message: 'LDAP 地址不能包含用户名或密码' });
  }
  await assertSafeOutboundHost(parsed.hostname, identityProviderOutboundAllowlist());
  return { url, host: parsed.hostname };
}

/**
 * 为 ldapts 提供带 DNS 安全校验的连接工厂：连接前按 allowlist 校验解析结果并固定到安全地址，
 * 同时保留原主机名用于 TLS 证书校验（证书仍按原主机名校验）。
 */
export function createLdapSafeConnections(allowlist: string[]): {
  createConnection: typeof net.connect;
  createSecureConnection: typeof tls.connect;
} {
  const lookup = createSafeOutboundLookup(allowlist);
  const createConnection = ((...args: unknown[]) => {
    const first = args[0];
    if (typeof first === 'object' && first !== null) {
      const options = first as net.TcpNetConnectOpts;
      return net.connect({ ...options, lookup });
    }
    const [port, host] = args as [number, string];
    return net.connect({ port, host, lookup });
  }) as typeof net.connect;
  const createSecureConnection = ((...args: unknown[]) => {
    const first = args[0];
    if (typeof first === 'object' && first !== null) {
      const options = first as tls.ConnectionOptions;
      // StartTLS 复用已通过安全 lookup 建立的 socket；host/servername 保持原主机名供证书校验
      return options.socket ? tls.connect(options) : tls.connect({ ...options, lookup });
    }
    const [port, host, options] = args as [number, string, tls.ConnectionOptions | undefined];
    return tls.connect({ ...(options ?? {}), port, host, lookup } as tls.ConnectionOptions);
  }) as typeof tls.connect;
  return { createConnection, createSecureConnection };
}

export interface IdentityProviderTargetFields {
  type?: string | null;
  issuer?: string | null;
  authorizationEndpoint?: string | null;
  tokenEndpoint?: string | null;
  userinfoEndpoint?: string | null;
  jwksUri?: string | null;
  samlSsoUrl?: string | null;
  ldapUrl?: string | null;
}

/** 保存/更新身份源时按类型校验所有会触发服务端出站的地址字段。 */
export async function validateIdentityProviderNetworkTargets(
  input: IdentityProviderTargetFields,
  effectiveType: string,
): Promise<void> {
  const type = input.type ?? effectiveType;
  if (type === 'oidc') {
    const fields: Array<[string | null | undefined, string]> = [
      [input.issuer, 'OIDC Issuer'],
      [input.authorizationEndpoint, 'OIDC 授权端点'],
      [input.tokenEndpoint, 'OIDC Token 端点'],
      [input.userinfoEndpoint, 'OIDC UserInfo 端点'],
      [input.jwksUri, 'OIDC JWKS 地址'],
    ];
    for (const [value, label] of fields) {
      if (value?.trim()) await assertIdentityProviderHttpTarget(value, label);
    }
  }
  if (type === 'saml' && input.samlSsoUrl?.trim()) {
    await assertIdentityProviderHttpTarget(input.samlSsoUrl, 'SAML SSO 地址');
  }
  if ((type === 'ldap' || type === 'ad') && input.ldapUrl?.trim()) {
    await assertIdentityProviderLdapTarget(input.ldapUrl);
  }
}
