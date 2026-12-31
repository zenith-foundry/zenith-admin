import { describe, expect, it } from 'vitest';
import type { AppBuilderAction, AppBuilderFrozenPlan } from '@zenith/shared/app-builder';
import { applyApprovedChangeInTransaction } from './app-builder-action-runner';
import type { AppBuilderTransactionContext } from './app-builder.service';
import type { AppBuilderCompiledModel } from '../../db/schema/app-builder';

function plan(overrides: Partial<AppBuilderFrozenPlan> = {}): AppBuilderFrozenPlan {
  return {
    version: 1,
    action: { key: 'transfer', label: '设备调拨', mode: 'ledger' },
    main: { model: 'device', recordId: 7, revision: 3 },
    inputs: { destination: '二号仓' },
    steps: [
      {
        key: 'update_main',
        kind: 'update',
        model: 'device',
        recordId: 7,
        expectedRevision: 3,
        values: { owner: '二号仓' },
      },
      {
        key: 'create_transfer',
        kind: 'create',
        model: 'transfer',
        values: {
          transfer_no: 'TR-1',
          device: 7,
        },
      },
    ],
    ...overrides,
  };
}

const change = (overrides: Partial<Record<string, unknown>> = {}) => ({
  requestedBy: 10,
  releaseVersion: 3,
  action: 'transfer',
  model: 'device',
  recordId: 7,
  recordRevision: 3,
  values: { destination: '二号仓' },
  plan: plan(),
  ...overrides,
});

function compiledModel(
  key: string,
  actions: AppBuilderAction[],
  operations: AppBuilderCompiledModel['policies'][number]['operations'] = [
    'read',
    'create',
    'update',
    'archive',
    'approve',
  ],
): AppBuilderCompiledModel {
  return {
    key,
    label: key,
    tableName: `ab_1_${key}`,
    fields: [
      { key: 'owner', label: '归属', type: 'text', column: 'f_owner' },
      { key: 'transfer_no', label: '单号', type: 'text', column: 'f_transfer_no' },
      { key: 'device', label: '设备', type: 'relation', targetModel: 'device', column: 'f_device' },
    ],
    views: [],
    policies: [
      {
        role: 'admin',
        scope: 'all',
        operations: [...operations],
        readFields: ['owner', 'transfer_no', 'device'],
        writeFields: ['owner', 'transfer_no', 'device'],
      },
    ],
    actions,
  };
}

const transferAction: AppBuilderAction = {
  key: 'transfer',
  label: '设备调拨',
  mode: 'ledger',
  inputs: [],
  steps: [],
};

describe('approved action plan error semantics', () => {
  it('rejects malformed frozen plans before touching business records', async () => {
    await expect(
      applyApprovedChangeInTransaction({} as AppBuilderTransactionContext, change({ plan: { version: 2 } })),
    ).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/冻结|方案/) });
  });

  it('rejects self approval and stale release versions before any write', async () => {
    const ctx = {
      actor: { userId: 10, roles: ['admin'] },
      release: { version: 3 },
      modelsByKey: new Map(),
    } as unknown as AppBuilderTransactionContext;
    await expect(applyApprovedChangeInTransaction(ctx, change())).rejects.toMatchObject({
      status: 403,
      message: expect.stringMatching(/无权审批自己的变更/),
    });
    const other = {
      ...ctx,
      actor: { userId: 11, roles: ['admin'] },
    } as unknown as AppBuilderTransactionContext;
    await expect(applyApprovedChangeInTransaction(other, change({ releaseVersion: 2 }))).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/旧的应用发布版本/),
    });
  });

  it('rejects changed or non-approval action bindings and missing approver permission', async () => {
    const ledgerModel = compiledModel('device', [transferAction]);
    const modelsByKey = new Map<string, AppBuilderCompiledModel>([
      ['device', ledgerModel],
      ['transfer', compiledModel('transfer', [])],
    ]);
    const ctx = {
      actor: { userId: 11, roles: ['admin'] },
      release: { version: 3 },
      modelsByKey,
    } as unknown as AppBuilderTransactionContext;
    await expect(
      applyApprovedChangeInTransaction(
        ctx,
        change({ plan: plan({ action: { key: 'transfer', label: '调拨', mode: 'immediate' } }) }),
      ),
    ).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/动作定义|提案绑定/) });
    await expect(
      applyApprovedChangeInTransaction(
        ctx,
        change({ plan: plan({ action: { key: 'missing', label: '调拨', mode: 'ledger' } }) }),
      ),
    ).rejects.toMatchObject({ status: 409 });

    const noApprove = compiledModel('device', [transferAction], ['read', 'update']);
    const noApproveCtx = {
      ...ctx,
      modelsByKey: new Map<string, AppBuilderCompiledModel>([
        ['device', noApprove],
        ['transfer', compiledModel('transfer', [])],
      ]),
    } as unknown as AppBuilderTransactionContext;
    await expect(applyApprovedChangeInTransaction(noApproveCtx, change())).rejects.toMatchObject({
      status: 403,
      message: expect.stringMatching(/无权审批/),
    });
  });
});
