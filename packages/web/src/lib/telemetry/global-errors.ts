import type { FrontendErrorTelemetryInput } from '../telemetry-types';

export function installGlobalErrorCapture(recordError: (input: FrontendErrorTelemetryInput) => void): void {
  if (typeof globalThis.addEventListener !== 'function') return;
  globalThis.addEventListener(
    'error',
    (event) => {
      const target = event.target as (HTMLElement & { src?: string; href?: string }) | null;
      if (target && target !== (globalThis as unknown as EventTarget) && target.tagName) {
        const sourceUrl = target.src || target.href;
        if (!sourceUrl) return;
        recordError({
          type: 'resource_error',
          level: 'warning',
          message: `Resource failed: ${target.tagName.toLowerCase()}`,
          sourceUrl,
        });
        return;
      }
      if (!event.message || event.message === 'Script error.') return;
      const filename = event.filename ?? '';
      if (filename.startsWith('chrome-extension://') || filename.startsWith('moz-extension://')) return;
      if (event.message.includes('ResizeObserver loop')) return;
      recordError({
        type: 'js_error',
        message: event.message,
        stack: event.error instanceof Error ? event.error.stack : undefined,
        sourceUrl: event.filename,
        lineNo: event.lineno,
        colNo: event.colno,
      });
    },
    true,
  );
  globalThis.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason as unknown;
    if (reason instanceof DOMException && reason.name === 'AbortError') return;
    let message = 'Unhandled rejection';
    if (reason instanceof Error) message = reason.message;
    else if (typeof reason === 'string') message = reason;
    else if (reason != null) {
      try {
        message = JSON.stringify(reason) ?? message;
      } catch {
        // 无法序列化的拒绝原因仅记录类型。
      }
    }
    recordError({
      type: 'promise_rejection',
      message,
      stack: reason instanceof Error ? reason.stack : undefined,
    });
  });
}
