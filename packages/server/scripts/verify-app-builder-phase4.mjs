/**
 * 阶段四应用搭建平台真实 API 回归：
 * - 工作台配置、统计 / 图表聚合、行 / 字段权限裁剪
 * - 台账与流程待办过滤、运行端审批、跨用户更新
 * - 角色预览只读模拟与角色权限裁剪
 * - 配置发布 / 结构发布区分、应用包 V2 全量交付与目标记录保留
 * - 含工作台 / 页面 / 表单 / 动作 / 关联列表元数据的结构迁移恢复
 */
export async function verifyAppBuilderPhase4({
  call,
  expectRejected,
  check,
  token,
  requester,
  approver,
  prefix,
  suffix,
}) {
  const read = async (path, key = token) => (await call(key, 'GET', path)).data;
  const write = async (path, body, key = token, method = 'POST') => (await call(key, method, path, body)).data;
  const validRole = (role) => /^[a-z][a-z0-9_]{0,31}$/.test(role);
  const roleKeys = [...new Set([...requester.roles, ...approver.roles])].filter(validRole);
  if (roleKeys.length === 0) throw new Error('Phase4 fixture requires at least one usable role key');
  const hiddenRole = `qa_hidden_${suffix}`.slice(0, 32);
  const targetRole = roleKeys[0];

  // ─── 1. 工作台 / 统计权限 / 待办 / 配置发布 ───────────────────────────────
  const appKey = `qa_ab_p4_${suffix}`;
  const copyKey = `qa_ab_p4_copy_${suffix}`;
  const detailFields = ['content', 'item'];
  const privateFields = ['title', 'value'];
  const itemPolicies = roleKeys.map((role) => ({
    role,
    scope: 'all',
    operations: ['read', 'create', 'update', 'export', 'approve'],
    readFields: ['name', 'category', 'amount'],
    writeFields: ['name', 'category', 'amount'],
  }));
  const notePolicies = roleKeys.map((role) => ({
    role,
    scope: 'all',
    operations: ['read', 'create', 'update', 'export', 'approve'],
    readFields: detailFields,
    writeFields: detailFields,
  }));
  const privatePolicies = roleKeys.map((role) => ({
    role,
    scope: 'own',
    operations: ['read', 'create', 'update'],
    readFields: privateFields,
    writeFields: privateFields,
  }));
  const definition = {
    schemaVersion: 2,
    models: [
      {
        key: 'item',
        label: '物资',
        fields: [
          { key: 'name', label: '名称', type: 'text', required: true, indexed: true },
          { key: 'category', label: '分类', type: 'enum', options: ['a', 'b'], required: true },
          { key: 'amount', label: '数量', type: 'integer', required: true },
          { key: 'secret', label: '隐藏金额', type: 'integer' },
        ],
        views: [
          {
            key: 'all',
            label: '全部物资',
            columns: ['name', 'category', 'amount'],
            filters: ['category'],
            sort: { field: 'name', direction: 'asc' },
          },
        ],
        policies: itemPolicies,
        actions: [
          {
            key: 'mark_done',
            label: '标记完成',
            mode: 'ledger',
            inputs: [{ key: 'note', label: '备注', type: 'text' }],
            steps: [
              {
                key: 'update_category',
                kind: 'update',
                target: { kind: 'main' },
                values: { category: { kind: 'literal', value: 'b' } },
              },
            ],
          },
        ],
      },
      {
        key: 'note',
        label: '关联记录',
        fields: [
          { key: 'content', label: '内容', type: 'text', required: true },
          { key: 'item', label: '物资', type: 'relation', targetModel: 'item', required: true },
        ],
        views: [{ key: 'all', label: '全部记录', columns: detailFields, filters: [] }],
        policies: notePolicies,
        actions: [],
      },
      {
        key: 'private_item',
        label: '个人物资',
        fields: [
          { key: 'title', label: '标题', type: 'text', required: true },
          { key: 'value', label: '数值', type: 'integer', required: true },
        ],
        views: [{ key: 'all', label: '我的物资', columns: privateFields, filters: [] }],
        policies: privatePolicies,
        actions: [],
      },
      {
        key: 'audit_secret',
        label: '隐藏模型',
        fields: [{ key: 'note', label: '隐藏说明', type: 'text' }],
        views: [{ key: 'all', label: '隐藏视图', columns: ['note'], filters: [] }],
        policies: [
          {
            role: hiddenRole,
            scope: 'all',
            operations: ['read'],
            readFields: ['note'],
            writeFields: [],
          },
        ],
        actions: [],
      },
    ],
    forms: [
      {
        key: 'item_create',
        label: '新增物资',
        model: 'item',
        operation: 'create',
        fields: [
          { key: 'name', label: '名称', order: 1, hidden: false, readOnly: false, required: true },
          { key: 'category', label: '分类', order: 2, hidden: false, readOnly: false, required: true },
          { key: 'amount', label: '数量', order: 3, hidden: false, readOnly: false, required: true },
        ],
      },
      {
        key: 'note_create',
        label: '新增关联记录',
        model: 'note',
        operation: 'create',
        fields: [
          { key: 'content', label: '内容', order: 1, hidden: false, readOnly: false, required: true },
          { key: 'item', label: '物资', order: 2, hidden: false, readOnly: true, required: true },
        ],
      },
    ],
    pages: [
      {
        key: 'home_workbench',
        label: '物资工作台',
        component: 'workbench',
        workbench: {
          widgets: [
            {
              key: 'item_count',
              title: '物资总数',
              kind: 'metric',
              width: 'half',
              model: 'item',
              viewKey: 'all',
              aggregation: 'count',
            },
            {
              key: 'item_amount_sum',
              title: '数量合计',
              kind: 'metric',
              width: 'half',
              model: 'item',
              aggregation: 'sum',
              field: 'amount',
            },
            {
              key: 'item_secret_sum',
              title: '隐藏金额合计',
              kind: 'metric',
              model: 'item',
              aggregation: 'sum',
              field: 'secret',
            },
            { key: 'private_count', title: '我的物资数', kind: 'metric', model: 'private_item', aggregation: 'count' },
            {
              key: 'private_value_sum',
              title: '我的物资值',
              kind: 'metric',
              model: 'private_item',
              aggregation: 'sum',
              field: 'value',
            },
            {
              key: 'hidden_model_count',
              title: '隐藏模型数',
              kind: 'metric',
              model: 'audit_secret',
              aggregation: 'count',
            },
            {
              key: 'category_chart',
              title: '分类数量',
              kind: 'chart',
              width: 'full',
              model: 'item',
              chartType: 'bar',
              groupBy: 'category',
              aggregation: 'sum',
              field: 'amount',
            },
            {
              key: 'category_pie',
              title: '分类占比',
              kind: 'chart',
              model: 'item',
              chartType: 'pie',
              groupBy: 'category',
              aggregation: 'count',
            },
            { key: 'todos', title: '我的待办', kind: 'todos', width: 'full', source: 'all' },
          ],
        },
      },
      {
        key: 'item_list',
        label: '物资列表',
        component: 'list',
        model: 'item',
        viewKey: 'all',
        createFormKey: 'item_create',
        detailPageKey: 'item_detail',
      },
      {
        key: 'item_detail',
        label: '物资详情',
        component: 'detail',
        model: 'item',
        relatedLists: [
          {
            key: 'notes',
            label: '关联记录',
            model: 'note',
            relationField: 'item',
            viewKey: 'all',
            createFormKey: 'note_create',
            detailPageKey: 'note_detail',
            createSuccess: 'refresh',
          },
        ],
      },
      {
        key: 'note_detail',
        label: '关联记录详情',
        component: 'detail',
        model: 'note',
      },
    ],
    navigation: [
      { key: 'nav_home', label: '工作台', pageKey: 'home_workbench' },
      { key: 'nav_items', label: '物资列表', pageKey: 'item_list' },
    ],
    home: { defaultPageKey: 'home_workbench', roleEntries: [] },
  };

  const created = await write(`${prefix}/apps`, { key: appKey, name: `QA 阶段四物资台账 ${suffix}` });
  const appId = created.id;
  const appPath = `${prefix}/apps/${appId}`;
  const recordPath = (model) => `${appPath}/models/${model}/records`;
  const saved = await write(appPath, { expectedRevision: created.revision, draft: definition }, token, 'PUT');
  const publishedV1 = await write(`${appPath}/publish`, { expectedRevision: saved.revision });
  check(publishedV1.activeVersion === 1, 'phase4 app publishes initial structure release v1');
  const releasesV1 = await read(`${appPath}/releases`);
  check(
    releasesV1[0]?.version === 1 && releasesV1[0]?.kind === 'structure',
    'initial release is marked as structure release',
  );

  const item1 = await write(recordPath('item'), {
    values: { name: `物资A-${suffix}`, category: 'a', amount: 10 },
  });
  const item2 = await write(recordPath('item'), {
    values: { name: `物资B-${suffix}`, category: 'a', amount: 20 },
  });
  const item3 = await write(recordPath('item'), {
    values: { name: `物资C-${suffix}`, category: 'b', amount: 5 },
  });
  await write(recordPath('private_item'), { values: { title: '私有A', value: 10 } });
  await write(recordPath('private_item'), { values: { title: '私有B', value: 20 } });
  await write(recordPath('private_item'), { values: { title: '私有C', value: 7 } }, approver.token);
  check(item1.id > 0 && item2.id > 0 && item3.id > 0, 'phase4 fixture records are created for requester and approver');

  const workbenchUrl = (id) => `${prefix}/apps/${id}/workbench?pageKey=home_workbench`;
  const metricValue = (workbench, key) => workbench.widgets.find((widget) => widget.key === key)?.value;
  const requesterResult = await read(workbenchUrl(appId), token);
  const approverResult = await read(workbenchUrl(appId), approver.token);
  check(
    requesterResult.widgets.some((widget) => widget.key === 'item_count') &&
      !requesterResult.widgets.some((widget) => widget.key === 'item_secret_sum') &&
      !requesterResult.widgets.some((widget) => widget.key === 'hidden_model_count') &&
      metricValue(requesterResult, 'item_count') === 3 &&
      metricValue(requesterResult, 'item_amount_sum') === 35 &&
      metricValue(requesterResult, 'private_count') === 2 &&
      metricValue(requesterResult, 'private_value_sum') === 30,
    'workbench enforces field permissions, model permissions and own row scope for requester',
  );
  check(
    approverResult.widgets.some((widget) => widget.key === 'item_count') &&
      !approverResult.widgets.some((widget) => widget.key === 'item_secret_sum') &&
      !approverResult.widgets.some((widget) => widget.key === 'hidden_model_count') &&
      metricValue(approverResult, 'private_count') === 1 &&
      metricValue(approverResult, 'private_value_sum') === 7,
    'workbench applies own row scope independently for approver',
  );
  const requesterChart = requesterResult.widgets.find((widget) => widget.key === 'category_chart');
  const requesterPie = requesterResult.widgets.find((widget) => widget.key === 'category_pie');
  check(
    requesterChart?.kind === 'chart' &&
      requesterChart.items.some((entry) => entry.label === 'a' && entry.value === 30) &&
      requesterChart.items.some((entry) => entry.label === 'b' && entry.value === 5) &&
      requesterPie?.kind === 'chart' &&
      requesterPie.items.some((entry) => entry.label === 'a' && entry.value === 2) &&
      requesterPie.items.some((entry) => entry.label === 'b' && entry.value === 1),
    'workbench chart groups and aggregates records within permissions',
  );
  const requesterRuntime = await read(`${prefix}/apps/${appId}/runtime`, token);
  const runtimeWorkbench = requesterRuntime.pages.find((page) => page.key === 'home_workbench');
  check(
    requesterRuntime.homePageKey === 'home_workbench' &&
      runtimeWorkbench?.component === 'workbench' &&
      runtimeWorkbench.workbench?.widgets.every(
        (widget) => widget.key !== 'item_secret_sum' && widget.key !== 'hidden_model_count',
      ),
    'runtime config trims workbench widgets by field and model permissions',
  );

  // ─── 2. 角色预览（只读模拟、权限裁剪、可见菜单与工作台）───────────────────
  const previewHidden = await read(`${prefix}/apps/${appId}/preview?role=${encodeURIComponent(hiddenRole)}`, token);
  check(
    previewHidden.models.some((model) => model.key === 'audit_secret') &&
      previewHidden.models.every((model) => model.key !== 'item') &&
      previewHidden.pages.some((page) => page.key === 'home_workbench') &&
      previewHidden.pages.some((page) => page.key !== 'item_list') &&
      previewHidden.navigation.length === 1 &&
      previewHidden.navigation[0]?.pageKey === 'home_workbench',
    'role preview reuses runtime trimming and shows workbench with permitted menus',
  );
  const previewHiddenWorkbench = previewHidden.pages.find((page) => page.key === 'home_workbench');
  check(
    previewHiddenWorkbench?.workbench?.widgets.some((widget) => widget.key === 'hidden_model_count') &&
      previewHiddenWorkbench.workbench.widgets.every((widget) => widget.key !== 'item_count') &&
      previewHiddenWorkbench.workbench.widgets.some((widget) => widget.key === 'todos'),
    'role preview applies simulated role permissions to workbench widgets without switching accounts',
  );
  await expectRejected(
    token,
    'GET',
    `${prefix}/apps/${appId}/preview?role=not_declared_role`,
    undefined,
    [400],
    'role preview rejects roles not declared by the application',
  );
  check(
    Array.isArray(await read(`${prefix}/role-options`, token)),
    'role option catalog endpoint returns tenant roles for package mapping',
  );

  // ─── 3. 台账待办 / 流程待办过滤与运行端审批 ───────────────────────────────
  const pending = await write(`${recordPath('item')}/${item1.id}/actions`, {
    action: 'mark_done',
    expectedRevision: item1.revision,
    inputs: { note: '待审批' },
  });
  const ledgerChange = pending.change;
  const approverTodosBefore = await read(workbenchUrl(appId), approver.token);
  const requesterTodosBefore = await read(workbenchUrl(appId), token);
  const todoWidget = (workbench) => workbench.widgets.find((widget) => widget.key === 'todos');
  check(
    approverTodosBefore.widgets.some(
      (widget) =>
        widget.key === 'todos' &&
        widget.items.some((item) => item.kind === 'ledger' && item.changeId === ledgerChange.id),
    ),
    'approver workbench shows actionable ledger todo for another user',
  );
  check(
    requesterTodosBefore.widgets.some(
      (widget) => widget.key === 'todos' && !widget.items.some((item) => item.changeId === ledgerChange.id),
    ),
    'requester workbench excludes own pending ledger change from todos',
  );
  const approved = await write(
    `${appPath}/changes/${ledgerChange.id}/decide`,
    { decision: 'approve', expectedRevision: ledgerChange.revision },
    approver.token,
  );
  check(
    approved.change?.status === 'applied' && approved.record?.values?.category === 'b',
    'approver completes ledger approval from runtime with server permission recheck',
  );
  const afterLedger = await read(workbenchUrl(appId), approver.token);
  check(
    afterLedger.widgets.some(
      (widget) => widget.key === 'todos' && !widget.items.some((item) => item.changeId === ledgerChange.id),
    ),
    'ledger todo disappears and workbench refreshes after approval',
  );
  const afterLedgerChart = afterLedger.widgets.find((widget) => widget.key === 'category_chart');
  check(
    afterLedgerChart?.kind === 'chart' &&
      afterLedgerChart.items.some((entry) => entry.label === 'a' && entry.value === 20) &&
      afterLedgerChart.items.some((entry) => entry.label === 'b' && entry.value === 15),
    'workbench aggregates update after ledger approval',
  );

  const workflowDefinition = await write('/api/workflows/definitions', {
    name: `QA 阶段四审批 ${suffix}`,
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
            label: '阶段四复核',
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
  await write(`/api/workflows/definitions/${workflowDefinition.id}/publish`);
  const currentApp = await read(appPath);
  const workflowDraft = structuredClone(currentApp.draft);
  const itemModel = workflowDraft.models.find((model) => model.key === 'item');
  itemModel.actions.push({
    key: 'escalate',
    label: '升级审批',
    mode: 'workflow',
    workflowDefinitionId: workflowDefinition.id,
    inputs: [{ key: 'reason', label: '原因', type: 'text', required: true }],
    steps: [
      {
        key: 'escalate_update',
        kind: 'update',
        target: { kind: 'main' },
        values: { category: { kind: 'literal', value: 'b' } },
      },
    ],
  });
  itemModel.views[0].columns = ['name', 'category', 'amount'];
  const configSaved = await write(
    appPath,
    { expectedRevision: currentApp.revision, draft: workflowDraft },
    token,
    'PUT',
  );
  const configValidation = await write(`${appPath}/validate`, { definition: workflowDraft });
  check(
    configValidation.ok && configValidation.releaseKind === 'config' && !configValidation.migration,
    'config-only change preflights as config release without schema migration',
  );
  const publishedV2 = await write(`${appPath}/publish`, { expectedRevision: configSaved.revision });
  const releasesV2 = await read(`${appPath}/releases`);
  check(
    publishedV2.activeVersion === 2 &&
      releasesV2.find((release) => release.version === 2)?.kind === 'config' &&
      releasesV2.find((release) => release.version === 1)?.kind === 'structure',
    'configuration publication is visibly distinguished from structure release history',
  );

  const workflowPending = await write(`${recordPath('item')}/${item2.id}/actions`, {
    action: 'escalate',
    expectedRevision: item2.revision,
    inputs: { reason: '需要复核' },
  });
  check(
    workflowPending.change?.workflowInstanceId > 0,
    'workflow action creates pending change linked to workflow instance',
  );
  const workflowTodos = await read(workbenchUrl(appId), approver.token);
  const requesterWorkflowTodos = await read(workbenchUrl(appId), token);
  const workflowTodo = todoWidget(workflowTodos)?.items.find(
    (item) => item.kind === 'workflow' && item.changeId === workflowPending.change.id,
  );
  check(
    workflowTodo?.workflowInstanceId === workflowPending.change.workflowInstanceId &&
      workflowTodo?.workflowTaskId > 0 &&
      requesterWorkflowTodos.widgets.some(
        (widget) =>
          widget.key === 'todos' &&
          widget.items.every((item) => item.kind !== 'workflow' || item.changeId !== workflowPending.change.id),
      ),
    'workflow todos show only tasks assigned to the current user within this application',
  );
  await write(`/api/workflows/tasks/${workflowTodo.workflowTaskId}/approve`, { comment: '阶段四同意' }, approver.token);
  const item2AfterWorkflow = await read(`${recordPath('item')}/${item2.id}`);
  const afterWorkflowTodos = await read(workbenchUrl(appId), approver.token);
  check(
    item2AfterWorkflow.values.category === 'b' &&
      afterWorkflowTodos.widgets.some(
        (widget) =>
          widget.key === 'todos' &&
          !widget.items.some((item) => item.kind === 'workflow' && item.changeId === workflowPending.change.id),
      ),
    'workflow approval applies change and removes the workflow todo',
  );

  // ─── 4. 应用包 V2 全量交付、角色 / 工作流映射与目标记录保留 ────────────────
  const pkg = await read(`${appPath}/package`);
  const pkgText = JSON.stringify(pkg.definition);
  check(
    pkg.format === 'zenith-app-builder' &&
      pkg.version === 2 &&
      pkg.release.version === 2 &&
      pkg.release.checksum.length === 64 &&
      pkg.definition.navigation.length === 2 &&
      pkg.definition.pages.some((page) => page.component === 'workbench') &&
      pkg.definition.pages.some((page) => page.relatedLists?.length) &&
      pkg.definition.forms.length === 2 &&
      pkg.definition.models.some((model) => model.actions.some((action) => action.mode === 'workflow')) &&
      pkgText.includes('item_secret_sum'),
    'application package V2 carries navigation, pages, forms, related lists, actions and workbench',
  );
  await expectRejected(
    token,
    'POST',
    `${prefix}/apps/import`,
    { key: `${copyKey}_bad`, name: '损坏应用包', package: { ...pkg, version: 1 } },
    [400],
    'package import rejects legacy non-V2 package versions',
  );
  const tampered = structuredClone(pkg);
  tampered.definition.pages[0].label = '被篡改页面';
  await expectRejected(
    token,
    'POST',
    `${prefix}/apps/import`,
    {
      key: `qa_p4_tampered_${suffix}`,
      name: '篡改应用包',
      package: tampered,
      workflowBindings: { [String(workflowDefinition.id)]: workflowDefinition.id },
    },
    [422],
    'package import rejects checksum mismatch',
  );
  const missingRole = await call(
    token,
    'POST',
    `${prefix}/apps/import`,
    {
      key: `qa_p4_no_role_${suffix}`,
      name: '缺少角色映射',
      package: pkg,
      workflowBindings: { [String(workflowDefinition.id)]: workflowDefinition.id },
    },
    [422],
  );
  check(
    String(missingRole.message ?? '').includes('角色'),
    'missing tenant role mapping returns a business message instead of platform role fallback',
  );
  const missingWorkflow = await call(
    token,
    'POST',
    `${prefix}/apps/import`,
    {
      key: `qa_p4_no_flow_${suffix}`,
      name: '缺少工作流映射',
      package: pkg,
      roleBindings: { [hiddenRole]: targetRole },
    },
    [422],
  );
  check(
    String(missingWorkflow.message ?? '').includes('工作流'),
    'missing workflow mapping returns a business message',
  );
  const imported = await write(`${prefix}/apps/import`, {
    key: copyKey,
    name: `QA 阶段四副本 ${suffix}`,
    package: pkg,
    roleBindings: { [hiddenRole]: targetRole },
    workflowBindings: { [String(workflowDefinition.id)]: workflowDefinition.id },
  });
  check(
    imported.key === copyKey && imported.activeVersion === null && imported.draft.pages.length === 4,
    'package import creates a fresh app with full V2 definition and no active release',
  );
  const copyPath = `${prefix}/apps/${imported.id}`;
  const copyPublished = await write(`${copyPath}/publish`, { expectedRevision: imported.revision });
  check(copyPublished.activeVersion === 1, 'imported V2 app publishes its first structure release');
  const copyList = await read(`${copyPath}/models/item/records?page=1&pageSize=10`);
  check(copyList.total === 0, 'package import does not copy source business records');
  const sourceAfterImport = await read(workbenchUrl(appId), token);
  check(metricValue(sourceAfterImport, 'item_count') === 3, 'source application records remain after import');

  const copyItem = await write(`${copyPath}/models/item/records`, {
    values: { name: `目标物资-${suffix}`, category: 'a', amount: 7 },
  });
  const sourceNow = await read(appPath);
  const sourceUpgradeDraft = structuredClone(sourceNow.draft);
  const sourceItem = sourceUpgradeDraft.models.find((model) => model.key === 'item');
  sourceItem.views[0].columns = ['name', 'category', 'amount'];
  const sourceWorkbench = sourceUpgradeDraft.pages.find((page) => page.key === 'home_workbench');
  sourceWorkbench.workbench.widgets.find((widget) => widget.key === 'item_count').title = '物资总数（升级）';
  sourceWorkbench.workbench.widgets.push({
    key: 'note_count',
    title: '关联记录数',
    kind: 'metric',
    model: 'note',
    aggregation: 'count',
  });
  const sourceV3Saved = await write(
    appPath,
    { expectedRevision: sourceNow.revision, draft: sourceUpgradeDraft },
    token,
    'PUT',
  );
  const sourceV3Published = await write(`${appPath}/publish`, { expectedRevision: sourceV3Saved.revision });
  check(sourceV3Published.activeVersion === 3, 'source publishes a config-only V3 package for upgrade');
  const pkgV3 = await read(`${appPath}/package`);
  check(
    pkgV3.release.version === 3 && pkgV3.release.checksum !== pkg.release.checksum,
    'V3 package has new source version and checksum',
  );
  const upgradeBindings = {
    package: pkgV3,
    roleBindings: { [hiddenRole]: targetRole },
    workflowBindings: { [String(workflowDefinition.id)]: workflowDefinition.id },
  };
  const previewUpgrade = await write(`${copyPath}/package/preview`, upgradeBindings);
  check(
    previewUpgrade.validation.ok &&
      previewUpgrade.validation.releaseKind === 'config' &&
      previewUpgrade.delivery.sourceVersion === 3 &&
      previewUpgrade.targetVersion === 1,
    'package upgrade preflight validates source/target versions and config-only impact',
  );
  const staged = await write(`${copyPath}/package/upgrade`, {
    ...upgradeBindings,
    expectedRevision: previewUpgrade.expectedRevision,
    fingerprint: previewUpgrade.fingerprint,
  });
  check(
    staged.activeVersion === 1 && staged.draft.pages[0].label === '物资工作台',
    'package upgrade writes draft while target stays on active release',
  );
  const targetDuringStage = await read(`${copyPath}/models/item/records/${copyItem.id}`);
  check(
    targetDuringStage.values.name === `目标物资-${suffix}` && targetDuringStage.values.amount === 7,
    'target business record remains unchanged before upgrade publication',
  );
  const copyV2 = await write(`${copyPath}/publish`, { expectedRevision: staged.revision });
  const copyReleases = await read(`${copyPath}/releases`);
  const copyWorkbench = await read(workbenchUrl(imported.id), token);
  const retainedCopyItem = await read(`${copyPath}/models/item/records/${copyItem.id}`);
  check(
    copyV2.activeVersion === 2 &&
      copyReleases.find((release) => release.version === 2)?.kind === 'config' &&
      copyWorkbench.widgets.some((widget) => widget.key === 'note_count') &&
      copyWorkbench.widgets.find((widget) => widget.key === 'item_count')?.title === '物资总数（升级）' &&
      metricValue(copyWorkbench, 'item_count') === 1 &&
      retainedCopyItem.values.name === `目标物资-${suffix}` &&
      retainedCopyItem.values.amount === 7,
    'upgrade publication preserves target records while delivering new workbench config',
  );
  await expectRejected(
    token,
    'POST',
    `${copyPath}/package/preview`,
    upgradeBindings,
    [409],
    'target upgrade rejects re-delivering the same source version',
  );
  await expectRejected(
    token,
    'POST',
    `${copyPath}/package/preview`,
    { ...upgradeBindings, package: pkg },
    [409],
    'package upgrade rejects downgrading to an older source version',
  );

  // ─── 5. 含工作台 / 关联元数据的结构迁移与恢复 ─────────────────────────────
  const recoveryKey = `qa_ab_p4_rec_${suffix}`;
  const recoveryDefinition = {
    schemaVersion: 2,
    models: [
      {
        key: 'item',
        label: '恢复物资',
        fields: [
          { key: 'name', label: '名称', type: 'text', required: true },
          { key: 'category', label: '分类', type: 'enum', options: ['a', 'b'], required: true },
          { key: 'amount', label: '数量', type: 'integer', required: true },
          { key: 'legacy_note', label: '旧备注', type: 'text' },
        ],
        views: [
          { key: 'all', label: '全部', columns: ['name', 'category', 'amount', 'legacy_note'], filters: ['category'] },
        ],
        policies: roleKeys.map((role) => ({
          role,
          scope: 'all',
          operations: ['read', 'create', 'update', 'export', 'approve'],
          readFields: ['name', 'category', 'amount', 'legacy_note'],
          writeFields: ['name', 'category', 'amount', 'legacy_note'],
        })),
        actions: [],
      },
      {
        key: 'legacy',
        label: '历史模型',
        fields: [
          { key: 'legacy_code', label: '历史编号', type: 'text', required: true, unique: true },
          { key: 'label', label: '历史名称', type: 'text' },
          { key: 'item', label: '物资', type: 'relation', targetModel: 'item' },
        ],
        views: [{ key: 'all', label: '全部', columns: ['legacy_code', 'label', 'item'], filters: [] }],
        policies: roleKeys.map((role) => ({
          role,
          scope: 'all',
          operations: ['read', 'create', 'update', 'approve'],
          readFields: ['legacy_code', 'label', 'item'],
          writeFields: ['legacy_code', 'label', 'item'],
        })),
        actions: [
          {
            key: 'retire_legacy',
            label: '归档历史记录',
            mode: 'ledger',
            inputs: [],
            steps: [
              {
                key: 'retire_update',
                kind: 'update',
                target: { kind: 'main' },
                values: { label: { kind: 'literal', value: 'retired' } },
              },
            ],
          },
        ],
      },
    ],
    forms: [
      {
        key: 'item_create',
        label: '新增恢复物资',
        model: 'item',
        operation: 'create',
        fields: [
          { key: 'name', label: '名称', order: 1, hidden: false, readOnly: false, required: true },
          { key: 'category', label: '分类', order: 2, hidden: false, readOnly: false, required: true },
          { key: 'amount', label: '数量', order: 3, hidden: false, readOnly: false, required: true },
          { key: 'legacy_note', label: '旧备注', order: 4, hidden: false, readOnly: false, required: false },
        ],
      },
    ],
    pages: [
      {
        key: 'home_workbench',
        label: '恢复工作台',
        component: 'workbench',
        workbench: {
          widgets: [
            { key: 'item_count', title: '恢复物资数', kind: 'metric', model: 'item', aggregation: 'count' },
            {
              key: 'item_amount_sum',
              title: '恢复数量合计',
              kind: 'metric',
              model: 'item',
              aggregation: 'sum',
              field: 'amount',
            },
            {
              key: 'category_chart',
              title: '恢复分类图',
              kind: 'chart',
              model: 'item',
              chartType: 'bar',
              groupBy: 'category',
              aggregation: 'sum',
              field: 'amount',
            },
            { key: 'todos', title: '待办', kind: 'todos' },
          ],
        },
      },
      {
        key: 'item_list',
        label: '恢复物资列表',
        component: 'list',
        model: 'item',
        viewKey: 'all',
        createFormKey: 'item_create',
        detailPageKey: 'item_detail',
      },
      {
        key: 'item_detail',
        label: '恢复物资详情',
        component: 'detail',
        model: 'item',
        relatedLists: [
          {
            key: 'legacy_records',
            label: '历史记录',
            model: 'legacy',
            relationField: 'item',
            viewKey: 'all',
          },
        ],
      },
    ],
    navigation: [
      { key: 'nav_home', label: '恢复工作台', pageKey: 'home_workbench' },
      { key: 'nav_items', label: '恢复物资列表', pageKey: 'item_list' },
    ],
    home: { defaultPageKey: 'home_workbench', roleEntries: [] },
  };
  const recoveryApp = await write(`${prefix}/apps`, { key: recoveryKey, name: `QA 阶段四恢复 ${suffix}` });
  const recoveryPath = `${prefix}/apps/${recoveryApp.id}`;
  const recoverySaved = await write(
    recoveryPath,
    { expectedRevision: recoveryApp.revision, draft: recoveryDefinition },
    token,
    'PUT',
  );
  const recoveryV1 = await write(`${recoveryPath}/publish`, { expectedRevision: recoverySaved.revision });
  const recoveryItem1 = await write(`${recoveryPath}/models/item/records`, {
    values: { name: '恢复前物资', category: 'a', amount: 5, legacy_note: '旧备注-保留' },
  });
  const recoveryLegacy = await write(`${recoveryPath}/models/legacy/records`, {
    values: { legacy_code: `LEG-${suffix}`, label: '历史一', item: recoveryItem1.id },
  });
  const recoveryBefore = await read(recoveryPath);
  const destructive = structuredClone(recoveryBefore.draft);
  const destructiveItem = destructive.models.find((model) => model.key === 'item');
  destructiveItem.fields = destructiveItem.fields.filter((field) => field.key !== 'legacy_note');
  destructiveItem.views[0].columns = destructiveItem.views[0].columns.filter((key) => key !== 'legacy_note');
  for (const policy of destructiveItem.policies) {
    policy.readFields = policy.readFields.filter((key) => key !== 'legacy_note');
    policy.writeFields = policy.writeFields.filter((key) => key !== 'legacy_note');
  }
  destructive.models = destructive.models.filter((model) => model.key !== 'legacy');
  destructive.forms[0].fields = destructive.forms[0].fields.filter((field) => field.key !== 'legacy_note');
  destructive.pages.find((page) => page.key === 'item_detail').relatedLists = undefined;
  const recoveryPreflight = await write(`${recoveryPath}/validate`, { definition: destructive });
  check(
    recoveryPreflight.ok &&
      recoveryPreflight.releaseKind === 'structure' &&
      recoveryPreflight.migration?.steps.some((step) => step.kind === 'remove-model') &&
      recoveryPreflight.migration?.steps.some((step) => step.kind === 'remove-field'),
    'destructive preflight detects removed model and field while retaining workbench config',
  );
  const destructiveSaved = await write(
    recoveryPath,
    { expectedRevision: recoveryBefore.revision, draft: destructive },
    token,
    'PUT',
  );
  const recoveryV2 = await write(`${recoveryPath}/publish`, {
    expectedRevision: destructiveSaved.revision,
    migrationFingerprint: recoveryPreflight.migration.fingerprint,
  });
  check(recoveryV2.activeVersion === 2, 'destructive structure release publishes with confirmed migration');
  const recoveryItem2 = await write(`${recoveryPath}/models/item/records`, {
    values: { name: '迁移后新增物资', category: 'a', amount: 9 },
  });
  const recoveryPlan = await read(`${recoveryPath}/releases/2/recovery`);
  check(
    recoveryPlan.steps.some((step) => step.model === '历史模型' && step.restoredRows === 1) &&
      recoveryPlan.steps.some((step) => step.field === '旧备注' && step.restoredRows === 1 && step.preservedRows === 1),
    'recovery preview includes removed model, removed field and post-migration rows',
  );
  const recovered = await write(`${recoveryPath}/releases/2/restore`, {
    expectedRevision: recoveryV2.revision,
    fingerprint: recoveryPlan.fingerprint,
  });
  check(
    recovered.activeVersion === 3 && recovered.draft.models.some((model) => model.key === 'legacy'),
    'recovery republishes restored model and keeps current workbench/page/action/form metadata',
  );
  const recoveredRuntime = await read(`${recoveryPath}/runtime`);
  const recoveredWorkbenchPage = recoveredRuntime.pages.find((page) => page.key === 'home_workbench');
  const recoveredDetailPage = recoveredRuntime.pages.find((page) => page.key === 'item_detail');
  check(
    recoveredRuntime.models.some(
      (model) => model.key === 'item' && model.fields.some((field) => field.key === 'legacy_note'),
    ) &&
      recoveredRuntime.models.some((model) => model.key === 'legacy') &&
      recoveredRuntime.models
        .find((model) => model.key === 'legacy')
        ?.actions.some((action) => action.key === 'retire_legacy') &&
      recoveredWorkbenchPage?.component === 'workbench' &&
      recoveredWorkbenchPage.workbench?.widgets.length === 4 &&
      recoveredDetailPage?.component === 'detail' &&
      !recoveredDetailPage.relatedLists?.length,
    'restored definition keeps current pages and workbench while restoring removed model metadata',
  );
  const recoveredWorkbench = await read(workbenchUrl(recoveryApp.id), token);
  check(
    metricValue(recoveredWorkbench, 'item_count') === 2 && metricValue(recoveredWorkbench, 'item_amount_sum') === 14,
    'workbench aggregates remain usable and include subsequent records after recovery',
  );
  const restoredItem1 = await read(`${recoveryPath}/models/item/records/${recoveryItem1.id}`);
  const restoredItem2 = await read(`${recoveryPath}/models/item/records/${recoveryItem2.id}`);
  const restoredLegacy = await read(`${recoveryPath}/models/legacy/records/${recoveryLegacy.id}`);
  check(
    restoredItem1.values.legacy_note === '旧备注-保留' &&
      restoredItem2.values.legacy_note === null &&
      restoredLegacy.values.legacy_code === `LEG-${suffix}` &&
      restoredLegacy.id === recoveryLegacy.id,
    'recovery restores historic values and model records while preserving later records and identities',
  );
}
