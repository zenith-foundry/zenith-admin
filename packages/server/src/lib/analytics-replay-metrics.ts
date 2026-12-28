import { Histogram, type Registry } from 'prom-client';

type SegmentSizeStage = 'received' | 'decoded';

const segmentBytes = new Histogram<'stage'>({
  name: 'zenith_analytics_replay_segment_bytes',
  help: 'Replay segment bytes at the privacy boundary, before or after decompression',
  labelNames: ['stage'],
  buckets: [4, 16, 64, 256, 512, 1024, 2048, 4096, 8192].map((kib) => kib * 1024),
  registers: [],
});

const sanitizeDuration = new Histogram({
  name: 'zenith_analytics_replay_segment_sanitize_duration_seconds',
  help: 'Time spent synchronously parsing, sanitizing and serializing decoded replay segments',
  buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1],
  registers: [],
});

export function registerReplaySegmentMetrics(registry: Registry): void {
  registry.registerMetric(segmentBytes);
  registry.registerMetric(sanitizeDuration);
}

export function observeReplaySegmentSize(stage: SegmentSizeStage, bytes: number): void {
  segmentBytes.observe({ stage }, bytes);
}

export function observeReplaySegmentSanitizeDuration(seconds: number): void {
  sanitizeDuration.observe(seconds);
}
