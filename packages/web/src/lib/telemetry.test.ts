import { afterEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  ready: Promise.withResolvers<void>(),
  recordError: vi.fn(),
}));

vi.mock('./telemetry/runtime', async () => {
  await state.ready.promise;
  return { createWebTelemetryRuntime: () => ({ recordError: state.recordError, instrumentRouter: vi.fn() }) };
});

afterEach(() => vi.unstubAllEnvs());

it('记录 SDK 下载期间的错误，启动缓冲限制为 20 条', async () => {
  vi.stubEnv('VITE_OTEL_ENABLED', 'true');
  const { initWebTelemetry, captureWebTelemetryError } = await import('./telemetry');

  const starting = initWebTelemetry({ entry: 'admin' });
  for (let index = 0; index < 21; index++) {
    captureWebTelemetryError({ type: 'js_error', message: `startup-${index}` });
  }
  expect(state.recordError).not.toHaveBeenCalled();
  state.ready.resolve();
  await starting;

  expect(state.recordError).toHaveBeenCalledTimes(20);
  expect(state.recordError).toHaveBeenLastCalledWith({ type: 'js_error', message: 'startup-19' });
  captureWebTelemetryError({ type: 'js_error', message: 'after-startup' });
  expect(state.recordError).toHaveBeenLastCalledWith({ type: 'js_error', message: 'after-startup' });
});
