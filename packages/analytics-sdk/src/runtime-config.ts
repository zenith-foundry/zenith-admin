import type { AnalyticsEnvironment, AnalyticsEventSource } from '@zenith/shared/analytics';

export function analyticsStorageKey(deploymentId: string | undefined, baseKey: string, appId: string): string {
  return `zenith:${deploymentId ?? 'default'}:analytics:${baseKey}:${appId === 'admin' ? 'admin' : appId}`;
}

export interface AnalyticsRuntimeBaseConfig {
  apiBase: string;
  tokenKey: string;
  /** Optional in-memory access token provider (takes precedence over localStorage[tokenKey]). */
  tokenProvider?: () => string | null | undefined;
  source: AnalyticsEventSource;
  appId: string;
  /** Stable derived-project identifier; separates SDK storage across same-origin subpath deployments. */
  deploymentId?: string;
  environment: AnalyticsEnvironment;
  consentProvider: () => boolean;
  siteKey?: string;
}

/** Resolve the current access token from the in-memory provider, falling back to legacy storage. */
export function resolveAnalyticsToken(
  runtime: Pick<AnalyticsRuntimeBaseConfig, 'tokenKey' | 'tokenProvider'>,
): string | null {
  if (runtime.tokenProvider) {
    try {
      return runtime.tokenProvider() || null;
    } catch {
      return null;
    }
  }
  try {
    return localStorage.getItem(runtime.tokenKey);
  } catch {
    return null;
  }
}
