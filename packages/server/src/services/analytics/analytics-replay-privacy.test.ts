import { gzipSync, gunzipSync } from 'node:zlib';
import { Registry } from 'prom-client';
import { beforeEach, describe, expect, it } from 'vitest';
import { registerReplaySegmentMetrics } from '../../lib/analytics-replay-metrics';
import { scrubReplaySegment } from './analytics-replay-privacy';

const registry = new Registry();
registerReplaySegmentMetrics(registry);

describe('replay segment privacy metrics', () => {
  beforeEach(() => registry.resetMetrics());

  it('records received and decoded sizes while keeping raw and compressed sanitization equivalent', async () => {
    const raw = Buffer.from(
      JSON.stringify([
        { type: 3, timestamp: 123, data: { source: 5, text: 'sample', href: '/docs?page=1#top', cookie: 'sample' } },
      ]),
    );
    const compressed = gzipSync(raw);
    for (const input of [raw, compressed]) {
      const output = await scrubReplaySegment(input, true);
      expect(JSON.parse(gunzipSync(output).toString('utf8'))).toEqual([
        { type: 3, timestamp: 123, data: { source: 5, text: '******', href: '/docs' } },
      ]);
    }

    const metrics = await registry.metrics();
    expect(metrics).toContain(
      `zenith_analytics_replay_segment_bytes_sum{stage="received"} ${raw.length + compressed.length}`,
    );
    expect(metrics).toContain(`zenith_analytics_replay_segment_bytes_sum{stage="decoded"} ${2 * raw.length}`);
    expect(metrics).toContain('zenith_analytics_replay_segment_sanitize_duration_seconds_count 2');
  });

  it('observes time spent rejecting invalid decoded JSON and preserves the validation response', async () => {
    await expect(scrubReplaySegment(Buffer.from('invalid JSON'), false)).rejects.toMatchObject({
      status: 400,
      message: '无法读取回放分片',
    });

    expect(await registry.metrics()).toContain('zenith_analytics_replay_segment_sanitize_duration_seconds_count 1');
  });
});
