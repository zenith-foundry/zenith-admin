import { describe, it, expect } from 'vitest';
import {
  createCmsDistributionRuleSchema,
  updateCmsDistributionRuleSchema,
  setCmsDistributionRuleStatusSchema,
  cmsDistributionContract,
} from '@zenith/shared/cms';

describe('distribution rule command boundaries', () => {
  const create = { name: 'QA rule', sourceSiteId: 3, sourceChannelId: 5, targetSiteId: 6, targetChannelId: 10 };
  const version = { expectedRevision: 1 };
  it('validates route and scheduling only on the full configuration', () => {
    expect(createCmsDistributionRuleSchema.safeParse({ ...create, targetSiteId: 3 }).success).toBe(false);
    expect(createCmsDistributionRuleSchema.safeParse({ ...create, mode: 'scheduled' }).success).toBe(false);
    expect(
      createCmsDistributionRuleSchema.safeParse({ ...create, mode: 'copy', scheduleCron: '0 9 * * *' }).success,
    ).toBe(false);
    expect(
      createCmsDistributionRuleSchema.safeParse({ ...create, mode: 'scheduled', scheduleCron: '0 9 * * *' }).success,
    ).toBe(true);
  });
  it('separates policy, status and immutable identity', () => {
    expect(updateCmsDistributionRuleSchema.parse({ ...version, remark: null })).toEqual({ ...version, remark: null });
    expect(updateCmsDistributionRuleSchema.parse({ ...version, scheduleCron: '0 9 * * *' })).toEqual({
      ...version,
      scheduleCron: '0 9 * * *',
    });
    expect(setCmsDistributionRuleStatusSchema.parse({ ...version, status: 'disabled' })).toEqual({
      ...version,
      status: 'disabled',
    });
    for (const input of [
      version,
      { status: 'disabled' },
      { name: 'old' },
      { ...version, status: 'disabled' },
      { ...version, ...create },
      { ...version, mode: 'mapping', name: 'old' },
    ]) {
      expect(updateCmsDistributionRuleSchema.safeParse(input).success).toBe(false);
    }
    for (const input of [
      version,
      { status: 'disabled' },
      { ...version, status: 'disabled', sourceSiteId: 3 },
      { ...version, status: 'enabled', remark: 'other' },
    ]) {
      expect(setCmsDistributionRuleStatusSchema.safeParse(input).success).toBe(false);
    }
    expect(cmsDistributionContract.setStatus.access).toMatchObject({ permission: 'cms:distribution:status' });
  });
});
