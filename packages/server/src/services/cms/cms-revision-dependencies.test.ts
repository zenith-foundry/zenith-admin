import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CmsContentRevisionSnapshot } from '@zenith/shared/cms';
import type { DbExecutor } from '../../db/types';
import { cmsAssetRights, cmsAssetVersions } from '../../db/schema/cms-design';
import { freezeCmsRevisionDependencies } from './cms-revision-dependencies.service';
import { ensureCmsAssetVersion } from './cms-design-versions.service';
import { freezeCmsMediaForAssets } from './cms-media.service';

vi.mock('./cms-vocabularies.service', () => ({ validateCmsTaxonomyTags: vi.fn() }));
vi.mock('./cms-design-versions.service', () => ({ ensureCmsAssetVersion: vi.fn() }));
vi.mock('./cms-media.service', () => ({ freezeCmsMediaForAssets: vi.fn() }));

const select = vi.fn();
const tx = { select } as unknown as DbExecutor;
const versions = Array.from({ length: 100 }, (_, index) => ({
  resourceId: index + 1,
  id: index + 101,
  url: `/image-${index}.jpg`,
}));
const snapshot = {
  assetVersions: Object.fromEntries(versions.map((v) => [v.resourceId, v.id])),
  tagIds: [],
} as unknown as CmsContentRevisionSnapshot;

describe('冻结 CMS 素材版本', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    select.mockReturnValue({
      from: (table: unknown) => ({ where: async () => (table === cmsAssetVersions ? versions : []) }),
    });
    vi.mocked(freezeCmsMediaForAssets).mockResolvedValue({});
  });

  it('固定版本只批量读取授权和版本，按资源 ID 解析 URL', async () => {
    const frozen = await freezeCmsRevisionDependencies(tx, 1, null, { ...snapshot, coverImage: 'cms-res://2' });
    expect(frozen.assetVersions).toEqual(snapshot.assetVersions);
    expect(frozen.snapshot.coverImage).toBe('/image-1.jpg');
    expect(select).toHaveBeenCalledTimes(2);
    expect(ensureCmsAssetVersion).not.toHaveBeenCalled();
  });

  it('拒绝把其它素材的版本绑定到当前资源', async () => {
    await expect(
      freezeCmsRevisionDependencies(tx, 1, null, { ...snapshot, assetVersions: { 1: 102 } }),
    ).rejects.toThrow('素材修订不存在');
  });

  it('拒绝已撤权的素材', async () => {
    select.mockReturnValueOnce({
      from: (table: unknown) => ({
        where: async () => (table === cmsAssetRights ? [{ resourceId: 2, revoked: true }] : []),
      }),
    });
    await expect(freezeCmsRevisionDependencies(tx, 1, null, snapshot)).rejects.toThrow('素材 #2 已撤权');
  });
});
