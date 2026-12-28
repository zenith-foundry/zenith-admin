import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  reportAppReleaseEvent: vi.fn(),
}));

vi.mock('../../services/ops/app-releases.service', () => ({
  reportAppReleaseEvent: mocks.reportAppReleaseEvent,
}));

import router from './public-app-releases';

const validEventBody = JSON.stringify({
  app: 'zenith-desktop',
  eventType: 'install_success',
  channel: 'stable',
  platform: 'windows',
  version: '1.2.3',
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.reportAppReleaseEvent.mockResolvedValue(undefined);
});

describe('POST /api/public/app-releases/events', () => {
  it('rejects an oversized event body before parsing or calling the service', async () => {
    const body = '{"padding":"' + 'x'.repeat(64 * 1024) + '"}';
    const res = await router.request('/events', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(body)),
      },
      body,
    });
    const json = await res.json();

    expect(res.status).toBe(413);
    expect(json.code).toBe(413);
    expect(mocks.reportAppReleaseEvent).not.toHaveBeenCalled();
  });

  it('accepts a valid small event body and forwards the validated payload', async () => {
    const res = await router.request('/events', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(validEventBody)),
      },
      body: validEventBody,
    });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.code).toBe(0);
    expect(mocks.reportAppReleaseEvent).toHaveBeenCalledWith({
      app: 'zenith-desktop',
      eventType: 'install_success',
      channel: 'stable',
      platform: 'windows',
      version: '1.2.3',
    });
  });
});
