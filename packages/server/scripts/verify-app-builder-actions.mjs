/**
 * 阶段三跨模型业务动作与审批编排真实 API 回归：
 * 台账审批动作在一次审批中更新主记录并创建独立调拨记录；覆盖输入冻结、重复提交回放、
 * 多目标事务写入、重复审批不重复写入、唯一约束冲突整体回滚与冲突状态。
 */
export async function verifyAppBuilderActions({
  call,
  expectRejected,
  check,
  token,
  requesterRoles,
  approver,
  approverRoles,
  prefix,
  suffix,
  idempotencyKeyFor,
}) {
  const appKey = `qa_ab_actions_${suffix}`;
  const roleKeys = [...new Set([...requesterRoles, ...approverRoles])].filter((role) =>
    /^[a-z][a-z0-9_]{0,31}$/.test(role),
  );
  const allOperations = ['read', 'create', 'update', 'archive', 'export', 'approve'];
  const deviceFields = ['code', 'owner', 'status'];
  const transferFields = ['transfer_code', 'device', 'destination', 'reason'];
  const policies = (fields) =>
    roleKeys.map((role) => ({
      role,
      scope: 'all',
      operations: allOperations,
      readFields: fields,
      writeFields: fields,
    }));
  const definition = {
    schemaVersion: 2,
    models: [
      {
        key: 'device',
        label: '设备',
        fields: [
          { key: 'code', label: '设备编号', type: 'text', required: true, unique: true },
          { key: 'owner', label: '归属', type: 'text', required: true },
          {
            key: 'status',
            label: '状态',
            type: 'enum',
            required: true,
            options: ['active', 'transferred'],
          },
        ],
        views: [
          {
            key: 'device_all',
            label: '设备清单',
            columns: deviceFields,
            filters: ['status'],
          },
        ],
        policies: policies(deviceFields),
        actions: [
          {
            key: 'transfer_device',
            label: '设备调拨',
            mode: 'ledger',
            inputs: [
              { key: 'destination', label: '调拨目的地', type: 'text', required: true },
              { key: 'reason', label: '调拨原因', type: 'text' },
            ],
            steps: [
              {
                key: 'update_owner',
                kind: 'update',
                target: { kind: 'main' },
                values: {
                  owner: { kind: 'input', key: 'destination' },
                },
              },
              {
                key: 'update_status',
                kind: 'update',
                target: { kind: 'main' },
                values: {
                  status: { kind: 'literal', value: 'transferred' },
                },
              },
              {
                key: 'create_transfer',
                kind: 'create',
                model: 'transfer',
                values: {
                  transfer_code: { kind: 'main_field', field: 'code' },
                  device: { kind: 'main_record' },
                  destination: { kind: 'input', key: 'destination' },
                  reason: { kind: 'input', key: 'reason' },
                },
              },
            ],
          },
        ],
      },
      {
        key: 'transfer',
        label: '调拨记录',
        fields: [
          { key: 'transfer_code', label: '调拨单号', type: 'text', required: true, unique: true },
          { key: 'device', label: '设备', type: 'relation', targetModel: 'device', required: true },
          { key: 'destination', label: '目的地', type: 'text', required: true },
          { key: 'reason', label: '原因', type: 'text' },
        ],
        views: [
          {
            key: 'transfer_all',
            label: '调拨记录',
            columns: transferFields,
            filters: [],
          },
        ],
        policies: policies(transferFields),
        actions: [],
      },
    ],
    forms: [
      {
        key: 'device_transfer_form',
        label: '设备调拨',
        model: 'device',
        operation: 'action',
        actionKey: 'transfer_device',
        fields: [
          { key: 'destination', label: '调拨目的地', order: 1, hidden: false, readOnly: false, required: true },
          { key: 'reason', label: '调拨原因', order: 2, hidden: false, readOnly: false, required: false },
        ],
      },
    ],
    pages: [
      {
        key: 'device_list',
        label: '设备列表',
        component: 'list',
        model: 'device',
        viewKey: 'device_all',
        actionFormKeys: ['device_transfer_form'],
      },
      {
        key: 'transfer_list',
        label: '调拨记录',
        component: 'list',
        model: 'transfer',
        viewKey: 'transfer_all',
      },
    ],
    navigation: [
      { key: 'nav_device', label: '设备', pageKey: 'device_list' },
      { key: 'nav_transfer', label: '调拨记录', pageKey: 'transfer_list' },
    ],
    home: { defaultPageKey: 'device_list', roleEntries: [] },
  };

  const created = (await call(token, 'POST', `${prefix}/apps`, { key: appKey, name: `QA 动作编排 ${suffix}` })).data;
  const appPath = `${prefix}/apps/${created.id}`;
  const saved = (await call(token, 'PUT', appPath, { expectedRevision: created.revision, draft: definition })).data;
  const validation = (await call(token, 'POST', `${appPath}/validate`, {})).data;
  check(validation.ok, 'cross-model approval action passes definition preflight');
  await call(token, 'POST', `${appPath}/publish`, { expectedRevision: saved.revision });

  const recordPath = (model) => `${appPath}/models/${model}/records`;
  const device = (
    await call(token, 'POST', recordPath('device'), {
      values: { code: `DEV-${suffix}`, owner: '一号仓', status: 'active' },
    })
  ).data;
  const actionPath = `${recordPath('device')}/${device.id}/actions`;
  const submitBody = {
    action: 'transfer_device',
    expectedRevision: device.revision,
    inputs: { destination: '二号仓', reason: '调拨验收' },
  };
  const submitKey = idempotencyKeyFor(actionPath);
  const pending = (await call(token, 'POST', actionPath, submitBody, [200], submitKey)).data;
  check(
    pending.record === null &&
      pending.change?.status === 'pending' &&
      pending.change.inputs?.destination === '二号仓' &&
      pending.change.steps?.length === 3 &&
      pending.change.steps.some((step) => step.kind === 'create' && step.model === 'transfer'),
    'approval action freezes validated inputs and cross-model write steps',
  );
  const replay = (await call(token, 'POST', actionPath, submitBody, [200], submitKey)).data;
  const stillPending = (await call(token, 'GET', `${appPath}/changes?page=1&pageSize=50`)).data;
  check(
    replay.change?.id === pending.change.id &&
      stillPending.list.filter((change) => change.status === 'pending').length === 1,
    'duplicate submission with the same idempotency key replays without a second pending change',
  );
  const unchanged = (await call(token, 'GET', `${recordPath('device')}/${device.id}`)).data;
  const transferBefore = (await call(token, 'GET', `${recordPath('transfer')}?page=1&pageSize=20`)).data;
  check(
    unchanged.values.owner === '一号仓' && unchanged.values.status === 'active' && transferBefore.total === 0,
    'pending cross-model action does not mutate any business record',
  );

  const decidePath = `${appPath}/changes/${pending.change.id}/decide`;
  const decideBody = { decision: 'approve', expectedRevision: pending.change.revision };
  const decideKey = idempotencyKeyFor(decidePath);
  const approved = (await call(approver.token, 'POST', decidePath, decideBody, [200], decideKey)).data;
  const approvedReplay = (await call(approver.token, 'POST', decidePath, decideBody, [200], decideKey)).data;
  const deviceAfter = (await call(token, 'GET', `${recordPath('device')}/${device.id}`)).data;
  const transferAfter = (await call(token, 'GET', `${recordPath('transfer')}?page=1&pageSize=20`)).data;
  check(
    approved.change?.status === 'applied' &&
      approved.record?.values?.owner === '二号仓' &&
      approved.record?.values?.status === 'transferred' &&
      transferAfter.total === 1 &&
      transferAfter.list[0]?.values.device === device.id &&
      transferAfter.list[0]?.values.destination === '二号仓' &&
      transferAfter.list[0]?.values.reason === '调拨验收',
    'single approval transaction updates the main record and creates the related record',
  );
  check(
    approvedReplay.change?.status === 'applied' &&
      transferAfter.total === 1 &&
      (await call(token, 'GET', `${recordPath('transfer')}?page=1&pageSize=20`)).data.total === 1,
    'duplicate approval request replay does not write a second time',
  );
  await expectRejected(
    approver.token,
    'POST',
    decidePath,
    decideBody,
    [409],
    'a new approval request against an already decided change is rejected',
  );

  const second = (
    await call(token, 'POST', actionPath, {
      action: 'transfer_device',
      expectedRevision: deviceAfter.revision,
      inputs: { destination: '三号仓', reason: '重复单号触发回滚' },
    })
  ).data;
  const conflict = (
    await call(approver.token, 'POST', `${appPath}/changes/${second.change.id}/decide`, {
      decision: 'approve',
      expectedRevision: second.change.revision,
    })
  ).data;
  const deviceAfterConflict = (await call(token, 'GET', `${recordPath('device')}/${device.id}`)).data;
  const transferAfterConflict = (await call(token, 'GET', `${recordPath('transfer')}?page=1&pageSize=20`)).data;
  check(
    conflict.change?.status === 'conflict' &&
      conflict.record === null &&
      deviceAfterConflict.values.owner === '二号仓' &&
      deviceAfterConflict.revision === deviceAfter.revision &&
      transferAfterConflict.total === 1,
    'failed later step rolls back earlier writes and records a visible conflict status',
  );
}
