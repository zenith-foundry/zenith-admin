export async function verifyAppBuilderExtensions({
  call,
  expectRejected,
  check,
  token,
  approver,
  appPath,
  recordPath,
  assetId,
  suffix,
}) {
  const read = async (path, key = token) => (await call(key, 'GET', path)).data;
  const write = async (path, body, key = token, method = 'POST') => (await call(key, method, path, body)).data;
  const app = await read(appPath);
  const draft = structuredClone(app.draft);
  const asset = draft.models.find(({ key }) => key === 'asset');
  const definition = await write('/api/workflows/definitions', {
    name: `QA 台账变更 ${suffix}`,
    formType: 'external',
    customForm: { createComponent: '', viewComponent: 'app-builder/AppBuilderApprovalView', variables: [] },
    flowData: {
      nodes: [
        {
          id: 'start',
          type: 'workflowNode',
          position: { x: 0, y: 0 },
          data: { key: 'start', type: 'start', label: '发起' },
        },
        {
          id: 'review',
          type: 'workflowNode',
          position: { x: 180, y: 0 },
          data: {
            key: 'review',
            type: 'approve',
            label: '台账复核',
            assigneeType: 'user',
            assigneeIds: [approver.userId],
            approvalType: 'manual',
            approveMethod: 'or',
            emptyStrategy: 'reject',
          },
        },
        {
          id: 'end',
          type: 'workflowNode',
          position: { x: 360, y: 0 },
          data: { key: 'end', type: 'end', label: '结束' },
        },
      ],
      edges: [
        { id: 's_r', source: 'start', target: 'review' },
        { id: 'r_e', source: 'review', target: 'end' },
      ],
      settings: { allowWithdraw: true, allowResubmit: false, notifyInitiator: false },
    },
  });
  await write(`/api/workflows/definitions/${definition.id}/publish`);
  const choices = await read('/api/app-builder/workflow-options');
  check(
    choices.some(({ id }) => id === definition.id),
    'published workflow is selectable in app designer',
  );
  const retireDraft = asset.actions.find(({ key }) => key === 'retire');
  retireDraft.mode = 'workflow';
  retireDraft.workflowDefinitionId = definition.id;
  const saved = await write(appPath, { expectedRevision: app.revision, draft }, token, 'PUT');
  const live = await write(`${appPath}/publish`, { expectedRevision: saved.revision });

  const record = `${recordPath('asset')}/${assetId}`;
  const submit = async (reason) => {
    const row = await read(record);
    return (
      await write(`${record}/actions`, {
        action: 'retire',
        expectedRevision: row.revision,
        inputs: { reason },
      })
    ).change;
  };
  const fetchWorkflow = async (change, key = token) =>
    read(`/api/workflows/instances/${change.workflowInstanceId}`, key);
  const changes = () => read(`${appPath}/changes?pageSize=100`);
  const pending = await submit('retired');
  check(
    pending.status === 'pending' && pending.workflowInstanceId > 0,
    'workflow link and frozen proposal commit together',
  );
  const task = (await fetchWorkflow(pending, approver.token)).tasks.find(({ status }) => status === 'pending');
  check(!!task, 'independent approver has a real work item');
  const snapshot = await read(
    `/api/app-builder/workflow-changes/${pending.id}/instances/${pending.workflowInstanceId}`,
    approver.token,
  );
  check(
    snapshot.inputs.reason === 'retired' && snapshot.steps?.[0]?.kind === 'update',
    'approver can read the frozen proposal in the workflow',
  );
  await expectRejected(
    approver.token,
    'POST',
    `${appPath}/changes/${pending.id}/decide`,
    { decision: 'approve', expectedRevision: pending.revision },
    [409],
    'native approval cannot bypass a workflow',
  );

  const candidate = structuredClone(draft);
  const target = candidate.models.find(({ key }) => key === 'asset');
  target.fields.find(({ key }) => key === 'quantity').type = 'text';
  target.fields.push({ key: 'reference_no', label: '新必填', type: 'text', required: true });
  const backfills = [{ model: 'asset', field: 'reference_no', value: '已补录' }];
  const blocked = await write(`${appPath}/validate`, { definition: candidate, migrationBackfills: backfills });
  check(
    blocked.issues.some(({ code }) => code === 'pending_workflow_changes'),
    'destructive schema changes wait for pending approval',
  );
  await write(`/api/workflows/tasks/${task.id}/approve`, { comment: '同意报废' }, approver.token);
  check((await read(record)).values.status === 'retired', 'workflow approval applies the business command');
  check(
    (await changes()).list.find(({ id }) => id === pending.id)?.status === 'applied',
    'workflow approval marks change applied',
  );

  const rejected = await submit('active');
  const rejectedWorkItem = (await fetchWorkflow(rejected, approver.token)).tasks.find(
    ({ status }) => status === 'pending',
  );
  await write(`/api/workflows/tasks/${rejectedWorkItem.id}/reject`, { comment: '保留当前状态' }, approver.token);
  check(
    (await read(record)).values.status === 'retired' &&
      (await changes()).list.find(({ id }) => id === rejected.id)?.status === 'rejected',
    'workflow rejection leaves the business row unchanged',
  );

  const withdrawn = await submit('active');
  await write(`/api/workflows/instances/${withdrawn.workflowInstanceId}/withdraw`, { reason: '撤回验收' });
  check(
    (await changes()).list.find(({ id }) => id === withdrawn.id)?.status === 'cancelled',
    'workflow withdrawal releases the pending change slot',
  );
  const staleChange = await submit('active');
  const editable = await read(record);
  await write(record, { expectedRevision: editable.revision, values: { remark: '审批期间的其他编辑' } }, token, 'PUT');
  const staleTask = (await fetchWorkflow(staleChange, approver.token)).tasks.find(({ status }) => status === 'pending');
  await write(`/api/workflows/tasks/${staleTask.id}/approve`, { comment: '流程通过，记录版本已变化' }, approver.token);
  check(
    (await changes()).list.find(({ id }) => id === staleChange.id)?.status === 'conflict' &&
      (await read(record)).values.status === 'retired',
    'workflow detects record conflicts without overriding newer values',
  );

  candidate.models = candidate.models.filter(({ key }) => key !== 'vendor');
  target.fields = target.fields.filter(({ key }) => key !== 'vendor');
  for (const form of candidate.forms.filter(({ model }) => model === 'asset')) {
    if (form.operation !== 'action') form.fields = form.fields.filter(({ key }) => key !== 'vendor');
  }
  const removeVendor = (keys) => keys.filter((key) => key !== 'vendor');
  for (const view of target.views) {
    view.columns = removeVendor(view.columns);
    view.filters = removeVendor(view.filters);
  }
  for (const policy of target.policies) {
    policy.readFields = [...removeVendor(policy.readFields), 'reference_no'];
    policy.writeFields = [...removeVendor(policy.writeFields), 'reference_no'];
  }
  const destructive = await write(appPath, { expectedRevision: live.revision, draft: candidate }, token, 'PUT');
  const noFill = await write(`${appPath}/validate`, {});
  check(
    !noFill.ok && noFill.issues.some(({ code }) => code === 'migration_constraint_violation'),
    'preflight rejects missing required backfill',
  );
  const blankFill = await write(`${appPath}/validate`, { migrationBackfills: [{ ...backfills[0], value: '   ' }] });
  check(
    !blankFill.ok && blankFill.issues.some(({ code }) => code === 'invalid_backfill_value'),
    'preflight rejects blank text backfill',
  );
  const plan = await write(`${appPath}/validate`, { migrationBackfills: backfills });
  check(
    plan.ok && plan.migration.steps.length === 4,
    'preflight detects type change, backfill, removed field and removed model',
  );
  await expectRejected(
    token,
    'POST',
    `${appPath}/publish`,
    { expectedRevision: destructive.revision, migrationBackfills: backfills },
    [409],
    'destructive publication requires confirming the exact plan',
  );
  await expectRejected(
    token,
    'POST',
    `${appPath}/publish`,
    {
      expectedRevision: destructive.revision,
      migrationBackfills: [{ ...backfills[0], value: '已更改' }],
      migrationFingerprint: plan.migration.fingerprint,
    },
    [409],
    'editing a backfill invalidates the confirmation',
  );
  check(
    (await read(appPath)).activeVersion === live.activeVersion &&
      (await read(record)).values.reference_no === undefined,
    'unconfirmed migrations leave the active schema and business record unchanged',
  );
  const activated = await write(`${appPath}/publish`, {
    expectedRevision: destructive.revision,
    migrationBackfills: backfills,
    migrationFingerprint: plan.migration.fingerprint,
  });
  check(activated.activeVersion === live.activeVersion + 1, 'confirmed migration publishes a new release');
  const latestRelease = (await read(`${appPath}/releases`))[0];
  check(
    latestRelease.migration?.fingerprint === plan.migration.fingerprint,
    'the immutable release retains the confirmed migration plan',
  );
  const converted = await read(record);
  check(
    typeof converted.values.quantity === 'string' &&
      converted.values.reference_no === '已补录' &&
      !('vendor' in converted.values),
    'migration keeps record identity while casting, filling and removing fields',
  );
  await expectRejected(
    token,
    'POST',
    `${appPath}/releases/${live.activeVersion}/activate`,
    { expectedRevision: activated.revision },
    [409],
    'a release predating destructive migration cannot point at the new tables',
  );

  const impossible = structuredClone(activated.draft);
  const impossibleField = impossible.models[0].fields.find(({ key }) => key === 'reference_no');
  impossibleField.type = 'integer';
  impossibleField.required = false;
  const invalidPlan = await write(`${appPath}/validate`, { definition: impossible });
  check(
    !invalidPlan.ok && invalidPlan.issues.some(({ code }) => code === 'migration_cast_failed'),
    'preflight scans type conversions even without a new constraint',
  );
  const impossibleDraft = await write(
    appPath,
    { expectedRevision: activated.revision, draft: impossible },
    token,
    'PUT',
  );
  await expectRejected(
    token,
    'POST',
    `${appPath}/publish`,
    {
      expectedRevision: impossibleDraft.revision,
      migrationFingerprint: invalidPlan.migration.fingerprint,
    },
    [400],
    'publishing rechecks invalid values even when given a preview fingerprint',
  );
  check(
    (await read(appPath)).activeVersion === activated.activeVersion &&
      (await read(record)).values.reference_no === '已补录',
    'failed conversion keeps the active release and original field value',
  );

  const clean = await write(
    appPath,
    { expectedRevision: impossibleDraft.revision, draft: activated.draft },
    token,
    'PUT',
  );
  const late = await write(recordPath('asset'), {
    values: {
      asset_code: `REC-${suffix}`,
      name: '迁移后新增设备',
      status: 'active',
      quantity: '4',
      reference_no: '新增',
    },
  });
  const recoveryUrl = `${appPath}/releases/${activated.activeVersion}/recovery`;
  const preview = await read(recoveryUrl);
  check(
    preview.steps.some(
      ({ destination, restoredRows, preservedRows }) =>
        destination === 'vendor' && restoredRows === 2 && preservedRows === 1,
    ),
    'recovery preview separates historical and post-migration records',
  );
  const restored = await write(`${appPath}/releases/${activated.activeVersion}/restore`, {
    expectedRevision: clean.revision,
    fingerprint: preview.fingerprint,
  });
  const old = await read(record);
  const added = await read(`${recordPath('asset')}/${late.id}`);
  const vendors = await read(recordPath('vendor'));
  check(
    restored.activeVersion === activated.activeVersion + 1 &&
      vendors.total > 0 &&
      typeof old.values.quantity_recovered === 'number',
    'recovery republishes deleted models and preserves original typed values',
  );
  check(
    added.values.reference_no === '新增' && added.values.vendor === null && added.values.quantity === '4',
    'recovery preserves data and identity of records inserted after the migration',
  );

  const publicationTask = await write(`${appPath}/publication-tasks`, {
    kind: 'publish',
    expectedRevision: restored.revision,
  });
  check(
    publicationTask.payload.appId === restored.id && Object.keys(publicationTask.payload).length === 2,
    'publication task exposes only its public scope',
  );
  const deadline = Date.now() + 40_000;
  let published;
  while (Date.now() < deadline) {
    published = await read(`/api/async-tasks/${publicationTask.id}`);
    if (!['pending', 'running'].includes(published.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 800));
  }
  check(
    published?.status === 'success' && published.result.version === restored.activeVersion + 1,
    `worker publishes exactly one release (${published?.errorMessage ?? published?.status})`,
  );
  const listing = await read(`${appPath}/publication-tasks`);
  check(
    listing.list.some(({ id, status }) => id === publicationTask.id && status === 'success'),
    'publication console reports the final status',
  );
}
