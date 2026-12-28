import { config } from '../../config';
import { assertSafeOutboundUrl } from '../outbound-url';

/**
 * AI 出站请求（LLM / embeddings 网关）的 SSRF 防护选项。
 * baseUrl 可由管理员 / 用户配置，必须启用出站校验；
 * 内网 LLM 网关（Ollama 等）通过 AI_OUTBOUND_PRIVATE_ALLOWLIST 显式放行。
 */
export const AI_SSRF_OPTIONS = {
  ssrfProtection: true as const,
  ssrfAllowlist: config.ai.outboundPrivateAllowlist,
};

/**
 * 用户个人 AI 配置的 baseUrl 严格校验：禁止私网、回环、链路本地与保留地址。
 * 用户配置不享受系统级 AI_OUTBOUND_PRIVATE_ALLOWLIST 白名单。
 */
export async function assertUserAiBaseUrlSafe(baseUrl: string | null | undefined): Promise<void> {
  if (!baseUrl) return;
  await assertSafeOutboundUrl(baseUrl, []);
}
