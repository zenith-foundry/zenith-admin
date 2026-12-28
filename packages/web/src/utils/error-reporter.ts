import {
  configureErrorReporterRuntime as configureSdkErrorReporterRuntime,
  reportError as reportSdkError,
} from '@zenith/analytics-sdk/error-reporter';
import type { ErrorReporterRuntimeConfig, ReportErrorOptions } from '@zenith/analytics-sdk/error-reporter';
import type { FrontendErrorType } from '@zenith/shared/analytics';
import type { AnalyticsEnvironment } from '@zenith/shared/analytics';
import { TOKEN_KEY } from '@zenith/shared/core';
import { config } from '@/config';
import { captureWebTelemetryError } from '@/lib/telemetry';

function resolveDefaultEnvironment(): AnalyticsEnvironment {
  const declared = (import.meta.env.VITE_ANALYTICS_ENVIRONMENT as string | undefined)?.trim();
  if (declared === 'production' || declared === 'staging' || declared === 'development') return declared;
  return import.meta.env.MODE === 'production' ? 'production' : 'development';
}

const TOKEN_PROVIDERS: Record<string, () => string | null> = {};

/** Register the in-memory access token source for an entry before reporting/tracking starts. */
export function registerAnalyticsTokenProvider(tokenKey: string, provider: () => string | null): void {
  TOKEN_PROVIDERS[tokenKey] = provider;
}

function webRuntimeDefaults(): Pick<
  ErrorReporterRuntimeConfig,
  'apiBase' | 'environment' | 'sdkVersion' | 'deploymentId'
> & { tokenProvider?: () => string | null } {
  return {
    apiBase: `${config.apiBaseUrl.replace(/\/+$/, '')}/api`,
    environment: resolveDefaultEnvironment(),
    sdkVersion: (import.meta.env.VITE_APP_VERSION as string) || undefined,
    deploymentId: config.deploymentId,
  };
}

configureSdkErrorReporterRuntime(webRuntimeDefaults());

export { configureErrorReporting, getRelease } from '@zenith/analytics-sdk/error-reporter';
export type { ErrorReporterRuntimeConfig, ReportErrorOptions } from '@zenith/analytics-sdk/error-reporter';

export function configureErrorReporterRuntime(next: Partial<ErrorReporterRuntimeConfig>): void {
  const tokenProvider =
    next.tokenProvider ?? (next.tokenKey ? TOKEN_PROVIDERS[next.tokenKey] : TOKEN_PROVIDERS[TOKEN_KEY]);
  configureSdkErrorReporterRuntime({ ...webRuntimeDefaults(), ...next, tokenProvider });
}

export function reportError(errorType: FrontendErrorType, message: string, options?: ReportErrorOptions): void {
  captureWebTelemetryError({
    type: errorType,
    message,
    level: options?.level === 'warning' ? 'warning' : 'error',
    stack: options?.stack,
    sourceUrl: options?.sourceUrl,
    lineNo: options?.lineNo,
    colNo: options?.colNo,
  });
  reportSdkError(errorType, message, options);
}
