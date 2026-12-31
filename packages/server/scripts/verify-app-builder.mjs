/**
 * 阶段 4 应用搭建平台真实 API 端到端回归 fixture。
 *
 * 运行前服务已启动，默认经 http://localhost:15373 的 /api 代理访问（API 13300）：
 *   BASE_URL=http://localhost:15373 node packages/server/scripts/verify-app-builder.mjs
 *
 * 可选 QA 登录变量（均不输出到日志）：
 *   QA_USERNAME / ZENITH_QA_ADMIN_USER / E2E_ADMIN_USERNAME，默认 admin
 *   QA_PASSWORD / ZENITH_QA_ADMIN_PASSWORD / E2E_ADMIN_PASSWORD，默认 123456
 *   QA_APPROVER_USERNAME / ZENITH_QA_APPROVER_USER，可选第二独立审批账号
 *   QA_APPROVER_PASSWORD / ZENITH_QA_APPROVER_PASSWORD，可选第二独立审批账号密码
 *   QA_TENANT_ID 可选，登录后切换租户视角
 *   QA_TENANT_CODE 可选，登录时附带租户编码
 *
 * 第二独立审批账号为必填：请求者不能审批本人变更，因此必须通过 QA_APPROVER_USERNAME /
 * QA_APPROVER_PASSWORD 提供与请求者具备相同可审批角色权限的另一个账号（口令不输出）。
 * 每次运行生成独立的 app key；不清理业务数据，不依赖数据库直连。
 */
import { randomBytes } from 'node:crypto';

const baseUrl = (process.env.BASE_URL ?? 'http://localhost:15373').replace(/\/$/, '');
const username =
  process.env.QA_USERNAME ?? process.env.ZENITH_QA_ADMIN_USER ?? process.env.E2E_ADMIN_USERNAME ?? 'admin';
const password =
  process.env.QA_PASSWORD ?? process.env.ZENITH_QA_ADMIN_PASSWORD ?? process.env.E2E_ADMIN_PASSWORD ?? '123456';
const approverUsernameEnv = process.env.QA_APPROVER_USERNAME ?? process.env.ZENITH_QA_APPROVER_USER;
const approverPasswordEnv = process.env.QA_APPROVER_PASSWORD ?? process.env.ZENITH_QA_APPROVER_PASSWORD;
const tenantIdEnv = process.env.QA_TENANT_ID;
const tenantCode = process.env.QA_TENANT_CODE;

const suffix = `${Date.now().toString(36).slice(-6)}${randomBytes(2).toString('hex')}`;
const appKey = `qa_ab_${suffix}`;
const copyKey = `qa_ab_${suffix}_c`;
const prefix = `/api/app-builder`;
let passed = 0;
let idempotencySeq = 0;

function nextIdempotencyKey(path) {
  idempotencySeq += 1;
  const scope = path.replace(/[^a-zA-Z0-9._~-]/g, '_').slice(0, 48);
  return `qa_ab_${suffix}_${idempotencySeq}_${scope}`.slice(0, 128);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function check(condition, name) {
  if (!condition) throw new Error(name);
  passed += 1;
  console.log(`PASS ${name}`);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function withQuery(path, query) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null) params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `${path}?${text}` : path;
}

async function call(token, method, path, body, accepted = [200], explicitIdempotencyKey) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const naturalOrProtocolOnly = path.startsWith('/api/auth/') || path.endsWith('/validate') || method === 'GET';
  if (!naturalOrProtocolOnly) {
    headers['idempotency-key'] = explicitIdempotencyKey ?? nextIdempotencyKey(path);
  }

  const retryableStatuses = new Set([502, 503, 504]);
  const maxAttempts = 8;
  let lastFailure = `${method} ${path}: request failed`;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let response;
    let text;
    try {
      response = await fetch(baseUrl + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      text = await response.text();
    } catch (error) {
      lastFailure = `${method} ${path}: network failure (${error?.name ?? 'Error'})`;
      if (attempt < maxAttempts) {
        await sleep(500 * attempt);
        continue;
      }
      throw new Error(lastFailure);
    }

    if (retryableStatuses.has(response.status) && attempt < maxAttempts) {
      await sleep(500 * attempt);
      continue;
    }

    let payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        if (retryableStatuses.has(response.status) && attempt < maxAttempts) {
          await sleep(500 * attempt);
          continue;
        }
        throw new Error(`${method} ${path}: response is not JSON (${response.status})`);
      }
    }
    if (!accepted.includes(response.status)) {
      throw new Error(`${method} ${path}: ${response.status} ${payload?.message ?? 'request failed'}`);
    }
    if (response.ok && payload && typeof payload === 'object' && 'code' in payload && payload.code !== 0) {
      throw new Error(`${method} ${path}: envelope code ${payload.code} ${payload.message ?? ''}`);
    }
    return { status: response.status, data: payload?.data, message: payload?.message };
  }

  throw new Error(lastFailure);
}

async function expectRejected(token, method, path, body, statuses, name) {
  const result = await call(token, method, path, body, statuses);
  check(statuses.includes(result.status), name);
}

async function login(loginUsername, loginPassword, devicePrefix) {
  const body = {
    username: loginUsername,
    password: loginPassword,
    deviceId: `${devicePrefix}_${suffix}`,
    ...(tenantCode ? { tenantCode } : {}),
  };
  const result = await call(null, 'POST', '/api/auth/login', body);
  if (!result.data?.token?.accessToken) {
    throw new Error('Login did not issue a token (MFA/captcha challenge or invalid QA credentials)');
  }
  let token = result.data.token.accessToken;
  let user = result.data.user;
  if (tenantIdEnv) {
    const switched = await call(token, 'POST', '/api/auth/switch-tenant', { tenantId: Number(tenantIdEnv) });
    token = switched.data?.accessToken ?? token;
    user = null;
  }
  if (!user || !Array.isArray(user.roles)) {
    user = (await call(token, 'GET', '/api/auth/me')).data;
  }
  const roles = (user?.roles ?? []).map((role) => role.code).filter(Boolean);
  return { token, roles, userId: user?.id };
}

async function resolveApprover(requester) {
  if (!approverUsernameEnv || !approverPasswordEnv) {
    throw new Error(
      'A second independent approver is required: set QA_APPROVER_USERNAME and QA_APPROVER_PASSWORD to another account with the same app-builder role policy',
    );
  }
  const actor = await login(approverUsernameEnv, approverPasswordEnv, 'qa_app_builder_approver');
  if (!actor.userId || actor.userId === requester.userId) {
    throw new Error('QA approver must resolve to a different account than the requester');
  }
  if (!actor.roles.some((role) => /^[a-z][a-z0-9_]{0,31}$/.test(role))) {
    throw new Error('QA approver has no enabled role key usable by app-builder policies');
  }
  return actor;
}

function buildDefinition(actorRoles) {
  const roleKeys = [...new Set(actorRoles)].filter((role) => /^[a-z][a-z0-9_]{0,31}$/.test(role));
  if (roleKeys.length === 0) {
    throw new Error('Logged-in actor has no role key usable by app-builder policies');
  }
  const ALL_OPERATIONS = ['read', 'create', 'update', 'archive', 'export', 'approve'];
  const assetFields = ['asset_code', 'name', 'quantity', 'price', 'status', 'vendor'];
  const vendorFields = ['vendor_code', 'vendor_name', 'tier'];
  const assetPolicies = roleKeys.map((role) => ({
    role,
    scope: 'all',
    operations: ALL_OPERATIONS,
    readFields: assetFields,
    writeFields: assetFields,
  }));
  const vendorPolicies = roleKeys.map((role) => ({
    role,
    scope: 'all',
    operations: ALL_OPERATIONS,
    readFields: vendorFields,
    writeFields: vendorFields,
  }));

  return {
    schemaVersion: 2,
    forms: [
      {
        key: 'asset_create',
        label: '新增设备',
        model: 'asset',
        operation: 'create',
        fields: assetFields.map((key, index) => {
          const field = [
            { key: 'asset_code', label: '资产编码', required: true },
            { key: 'name', label: '资产名称', required: true },
            { key: 'quantity', label: '数量', required: true },
            { key: 'price', label: '原值', required: false },
            { key: 'status', label: '状态', required: true },
            { key: 'vendor', label: '供应商', required: false },
          ].find((item) => item.key === key);
          return {
            key,
            label: field?.label ?? key,
            order: index + 1,
            hidden: false,
            readOnly: false,
            required: Boolean(field?.required),
          };
        }),
      },
    ],
    pages: [
      {
        key: 'asset_list',
        label: '设备列表',
        component: 'list',
        model: 'asset',
        viewKey: 'asset_default',
        createFormKey: 'asset_create',
      },
    ],
    navigation: [{ key: 'nav_asset', label: '设备列表', pageKey: 'asset_list' }],
    home: { defaultPageKey: 'asset_list', roleEntries: [] },
    models: [
      {
        key: 'asset',
        label: '设备资产',
        fields: [
          { key: 'asset_code', label: '资产编号', type: 'text', required: true, unique: true, indexed: true },
          { key: 'name', label: '资产名称', type: 'text', required: true, indexed: true },
          { key: 'quantity', label: '数量', type: 'integer', required: true },
          { key: 'price', label: '原值', type: 'decimal' },
          {
            key: 'status',
            label: '状态',
            type: 'enum',
            required: true,
            options: ['active', 'idle', 'retired'],
            indexed: true,
          },
          { key: 'vendor', label: '供应商', type: 'relation', targetModel: 'vendor' },
        ],
        views: [
          {
            key: 'asset_default',
            label: '设备清单',
            columns: assetFields,
            filters: ['status', 'vendor'],
            sort: { field: 'asset_code', direction: 'asc' },
          },
        ],
        policies: assetPolicies,
        actions: [
          {
            key: 'retire',
            label: '报废',
            mode: 'ledger',
            inputs: [{ key: 'reason', label: '报废原因', type: 'text', required: true }],
            steps: [
              {
                key: 'update_status',
                kind: 'update',
                target: { kind: 'main' },
                values: { status: { kind: 'literal', value: 'retired' } },
              },
            ],
          },
        ],
      },
      {
        key: 'vendor',
        label: '供应商',
        fields: [
          { key: 'vendor_code', label: '供应商编码', type: 'text', required: true, unique: true, indexed: true },
          { key: 'vendor_name', label: '供应商名称', type: 'text', required: true },
          {
            key: 'tier',
            label: '分级',
            type: 'enum',
            options: ['a', 'b', 'c'],
          },
        ],
        views: [
          {
            key: 'vendor_default',
            label: '供应商清单',
            columns: vendorFields,
            filters: [],
            sort: { field: 'vendor_code', direction: 'asc' },
          },
        ],
        policies: vendorPolicies,
        actions: [],
      },
    ],
  };
}

const requester = await login(username, password, 'qa_app_builder_requester');
const approver = await resolveApprover(requester);
const token = requester.token;
const approverToken = approver.token;
console.log(`Fixture app key: ${appKey}`);

const appBase = `${prefix}/apps`;
const definition = buildDefinition([...requester.roles, ...approver.roles]);

// 1. 建应用、校验无效引用、保存草稿、发布 v1
const created = (
  await call(token, 'POST', appBase, {
    key: appKey,
    name: `QA 应用台账 ${suffix}`,
  })
).data;
check(created?.id > 0 && created.key === appKey && created.activeVersion === null, 'create app preserves empty draft');

const appId = created.id;
const appPath = `${appBase}/${appId}`;
const modelPath = (model) => `${appPath}/models/${encodeURIComponent(model)}`;
const recordPath = (model) => `${modelPath(model)}/records`;

const emptyValidation = (await call(token, 'POST', `${appPath}/validate`, {})).data;
check(emptyValidation?.ok === false && emptyValidation.issues.length > 0, 'validate stored empty draft rejects');

const invalidDefinition = clone(definition);
invalidDefinition.models[0].fields.find((field) => field.key === 'vendor').targetModel = 'missing_model';
invalidDefinition.models[0].views[0].columns.push('missing_column');
invalidDefinition.models[0].actions[0].steps[0].values.missing_action_field = { kind: 'literal', value: 1 };
invalidDefinition.models[0].policies[0].readFields.push('missing_read_field');
const invalidValidation = (await call(token, 'POST', `${appPath}/validate`, { definition: invalidDefinition })).data;
const invalidCodes = new Set((invalidValidation?.issues ?? []).map((issue) => issue.code));
check(
  invalidValidation?.ok === false &&
    invalidCodes.has('unknown_relation_target') &&
    invalidCodes.has('unknown_view_column') &&
    invalidCodes.has('unknown_action_step_field') &&
    invalidCodes.has('unknown_read_field'),
  'API compiler reports invalid relation/view/action/policy references',
);

const saved = (
  await call(token, 'PUT', appPath, {
    expectedRevision: created.revision,
    draft: definition,
  })
).data;
check(
  saved.revision === created.revision + 1 &&
    saved.draft.models.length === 2 &&
    saved.draft.models[0].fields.find((field) => field.key === 'asset_code')?.unique === true,
  'save draft persists valid two-model definition',
);

await expectRejected(
  token,
  'PUT',
  appPath,
  { expectedRevision: created.revision, draft: definition },
  [409],
  'stale draft revision is rejected with 409',
);

const published = (await call(token, 'POST', `${appPath}/publish`, { expectedRevision: saved.revision })).data;
check(
  published.activeVersion === 1 && published.revision === saved.revision + 1,
  'publish v1 activates immutable release',
);

await expectRejected(
  token,
  'POST',
  `${appPath}/publish`,
  { expectedRevision: saved.revision },
  [409],
  'stale publish revision is rejected with 409',
);

const releasesV1 = (await call(token, 'GET', `${appPath}/releases`)).data;
check(releasesV1.length === 1 && releasesV1[0].version === 1, 'release list contains v1');

// 2. Runtime 与记录 CRUD、唯一冲突、关系、筛选、乐观锁
const runtimeV1 = (await call(token, 'GET', `${appPath}/runtime`)).data;
check(
  runtimeV1.version === 1 &&
    runtimeV1.models.some((model) => model.key === 'asset' && model.fields.some((field) => field.key === 'status')) &&
    runtimeV1.models.some((model) => model.key === 'vendor'),
  'runtime v1 exposes policies, fields and actions for current actor',
);

const vendorCode = `V-${suffix}`;
const vendor = (
  await call(token, 'POST', recordPath('vendor'), {
    values: { vendor_code: vendorCode, vendor_name: `供应商 ${suffix}`, tier: 'a' },
  })
).data;
check(vendor.id > 0 && vendor.revision === 1 && vendor.values.vendor_code === vendorCode, 'create vendor record');

await expectRejected(
  token,
  'POST',
  recordPath('vendor'),
  { values: { vendor_code: vendorCode, vendor_name: '重复供应商', tier: 'b' } },
  [400, 409],
  'unique vendor_code rejects duplicate record',
);

const assetCode1 = `A-${suffix}-1`;
const assetCode2 = `A-${suffix}-2`;
const asset1 = (
  await call(token, 'POST', recordPath('asset'), {
    values: {
      asset_code: assetCode1,
      name: '测试设备一',
      quantity: 3,
      price: '100.50',
      status: 'active',
      vendor: vendor.id,
    },
  })
).data;
check(
  asset1.id > 0 &&
    asset1.revision === 1 &&
    asset1.values.vendor === vendor.id &&
    asset1.values.quantity === 3 &&
    typeof asset1.values.price === 'string' &&
    Number(asset1.values.price) === 100.5,
  'create asset with integer/decimal/relation values',
);

const fetchedAsset = (await call(token, 'GET', `${recordPath('asset')}/${asset1.id}`)).data;
check(
  fetchedAsset.id === asset1.id && fetchedAsset.values.asset_code === assetCode1 && fetchedAsset.values.quantity === 3,
  'get record returns persisted values',
);

const asset2 = (
  await call(token, 'POST', recordPath('asset'), {
    values: { asset_code: assetCode2, name: '测试设备二', quantity: 1, status: 'idle' },
  })
).data;
check(asset2.id > 0 && asset2.values.status === 'idle', 'create second asset');

await expectRejected(
  token,
  'POST',
  recordPath('asset'),
  {
    values: {
      asset_code: assetCode1,
      name: '重复编号设备',
      quantity: 1,
      status: 'idle',
    },
  },
  [400, 409],
  'unique asset_code rejects duplicate record',
);

await expectRejected(
  token,
  'POST',
  recordPath('asset'),
  {
    values: {
      asset_code: `A-${suffix}-bad-rel`,
      name: '无效关系设备',
      quantity: 1,
      status: 'active',
      vendor: 987654321,
    },
  },
  [400, 409],
  'relation field rejects nonexistent target record',
);

const updatedAsset1 = (
  await call(token, 'PUT', `${recordPath('asset')}/${asset1.id}`, {
    expectedRevision: asset1.revision,
    values: { name: '测试设备一（已更新）', quantity: 4, price: '120.25' },
  })
).data;
check(
  updatedAsset1.revision === asset1.revision + 1 &&
    updatedAsset1.values.name === '测试设备一（已更新）' &&
    updatedAsset1.values.quantity === 4 &&
    Number(updatedAsset1.values.price) === 120.25 &&
    updatedAsset1.values.status === 'active',
  'update record increments revision and preserves untouched fields',
);

await expectRejected(
  token,
  'PUT',
  `${recordPath('asset')}/${asset1.id}`,
  { expectedRevision: asset1.revision, values: { quantity: 99 } },
  [409],
  'stale record revision is rejected with 409',
);

const activeList = (
  await call(
    token,
    'GET',
    withQuery(recordPath('asset'), {
      page: 1,
      pageSize: 50,
      filters: JSON.stringify({ status: 'active' }),
    }),
  )
).data;
check(
  activeList.list.some((record) => record.id === asset1.id) &&
    !activeList.list.some((record) => record.id === asset2.id) &&
    activeList.list.every((record) => record.values.status === 'active'),
  'listRecords applies JSON filter',
);

const searched = (
  await call(token, 'GET', withQuery(recordPath('asset'), { page: 1, pageSize: 20, search: assetCode1 }))
).data;
check(
  searched.list.some((record) => record.id === asset1.id) && searched.total >= 1,
  'listRecords applies search string',
);

const relatedList = (
  await call(
    token,
    'GET',
    withQuery(recordPath('asset'), {
      page: 1,
      pageSize: 20,
      filters: JSON.stringify({ vendor: vendor.id }),
    }),
  )
).data;
check(
  relatedList.list.some((record) => record.id === asset1.id) && relatedList.list.length >= 1,
  'listRecords filters by relation value',
);

const sortedList = (
  await call(
    token,
    'GET',
    withQuery(recordPath('asset'), {
      page: 1,
      pageSize: 20,
      sortField: 'quantity',
      sortDirection: 'desc',
    }),
  )
).data;
check(
  sortedList.list.findIndex((record) => record.id === asset1.id) <
    sortedList.list.findIndex((record) => record.id === asset2.id),
  'listRecords applies sort field and direction',
);

const exported = (
  await call(
    token,
    'GET',
    withQuery(`${recordPath('asset')}/export`, {
      filters: JSON.stringify({ status: 'active' }),
      sortField: 'asset_code',
      sortDirection: 'asc',
    }),
  )
).data;
check(
  Array.isArray(exported.columns) &&
    exported.columns.includes('asset_code') &&
    exported.columns.includes('status') &&
    exported.rows.some((record) => record.id === asset1.id),
  'exportRecords returns columns and filtered rows',
);

// 3. 审批动作、受审批字段防绕过、通过/驳回
await expectRejected(
  token,
  'PUT',
  `${recordPath('asset')}/${asset1.id}`,
  { expectedRevision: updatedAsset1.revision, values: { status: 'retired' } },
  [400, 403],
  'direct update cannot bypass approval-protected field',
);

const pending1 = (
  await call(token, 'POST', `${recordPath('asset')}/${asset1.id}/actions`, {
    action: 'retire',
    expectedRevision: updatedAsset1.revision,
    inputs: { reason: '已损坏' },
  })
).data;
check(
  pending1.record === null &&
    pending1.change?.id > 0 &&
    pending1.change.status === 'pending' &&
    pending1.change.recordId === asset1.id &&
    pending1.change.model === 'asset' &&
    pending1.change.inputs?.reason === '已损坏' &&
    pending1.change.steps?.some((step) => step.kind === 'update' && step.model === 'asset'),
  'approval action creates pending change without mutating record',
);

const unchangedAfterProposal = (await call(token, 'GET', `${recordPath('asset')}/${asset1.id}`)).data;
check(
  unchangedAfterProposal.revision === updatedAsset1.revision && unchangedAfterProposal.values.status === 'active',
  'record remains unchanged while action awaits approval',
);

const changes = (await call(token, 'GET', withQuery(`${appPath}/changes`, { page: 1, pageSize: 50 }))).data;
check(
  changes.list.some((change) => change.id === pending1.change.id),
  'listChanges exposes pending change',
);

await expectRejected(
  token,
  'POST',
  `${appPath}/changes/${pending1.change.id}/decide`,
  { decision: 'approve', expectedRevision: pending1.change.revision },
  [403],
  'requester cannot approve own pending change',
);
const afterSelfApprovalAttempt = (await call(token, 'GET', withQuery(`${appPath}/changes`, { page: 1, pageSize: 50 })))
  .data;
check(
  afterSelfApprovalAttempt.list.find((change) => change.id === pending1.change.id)?.status === 'pending',
  'self-approval rejection leaves change pending',
);

await expectRejected(
  approverToken,
  'POST',
  `${appPath}/changes/${pending1.change.id}/decide`,
  { decision: 'approve', expectedRevision: pending1.change.revision + 10 },
  [409],
  'stale change revision is rejected with 409',
);

const approvedChange = (
  await call(approverToken, 'POST', `${appPath}/changes/${pending1.change.id}/decide`, {
    decision: 'approve',
    expectedRevision: pending1.change.revision,
  })
).data;
check(
  approvedChange.change?.status === 'applied' &&
    approvedChange.record?.values?.status === 'retired' &&
    approvedChange.record.revision > updatedAsset1.revision,
  'independent approver applies reserved field and increments record revision',
);

await expectRejected(
  approverToken,
  'POST',
  `${appPath}/changes/${pending1.change.id}/decide`,
  { decision: 'approve', expectedRevision: approvedChange.change.revision },
  [400, 409],
  'decided change cannot be applied twice',
);

const pending2 = (
  await call(token, 'POST', `${recordPath('asset')}/${asset2.id}/actions`, {
    action: 'retire',
    expectedRevision: asset2.revision,
    inputs: { reason: '待报废' },
  })
).data;
const rejectedChange = (
  await call(approverToken, 'POST', `${appPath}/changes/${pending2.change.id}/decide`, {
    decision: 'reject',
    expectedRevision: pending2.change.revision,
  })
).data;
const asset2AfterReject = (await call(token, 'GET', `${recordPath('asset')}/${asset2.id}`)).data;
check(
  rejectedChange.change?.status === 'rejected' &&
    asset2AfterReject.values.status === 'idle' &&
    asset2AfterReject.revision === asset2.revision,
  'rejecting change leaves record values and revision untouched',
);

// 4. 升级：不兼容必填字段被拒，兼容字段发布后旧数据仍在
const appBeforeUpgrade = (await call(token, 'GET', appPath)).data;
const incompatibleDraft = clone(appBeforeUpgrade.draft);
incompatibleDraft.models
  .find((model) => model.key === 'asset')
  .fields.push({ key: 'serial_no', label: '序列号', type: 'text', required: true });
const incompatibleSaved = (
  await call(token, 'PUT', appPath, {
    expectedRevision: appBeforeUpgrade.revision,
    draft: incompatibleDraft,
  })
).data;
await expectRejected(
  token,
  'POST',
  `${appPath}/publish`,
  { expectedRevision: incompatibleSaved.revision },
  [400],
  'publish rejects required field added to a model with existing rows',
);

const compatibleDraft = clone(incompatibleDraft);
const compatibleAsset = compatibleDraft.models.find((model) => model.key === 'asset');
compatibleAsset.fields = compatibleAsset.fields.filter((field) => field.key !== 'serial_no');
compatibleAsset.fields.push({ key: 'remark', label: '备注', type: 'text' });
for (const policy of compatibleAsset.policies) {
  policy.readFields.push('remark');
  policy.writeFields.push('remark');
}
const compatibleSaved = (
  await call(token, 'PUT', appPath, {
    expectedRevision: incompatibleSaved.revision,
    draft: compatibleDraft,
  })
).data;
const publishedV2 = (await call(token, 'POST', `${appPath}/publish`, { expectedRevision: compatibleSaved.revision }))
  .data;
check(
  publishedV2.activeVersion === 2 && publishedV2.revision === compatibleSaved.revision + 1,
  'compatible additive field publishes v2',
);

const runtimeV2 = (await call(token, 'GET', `${appPath}/runtime`)).data;
const runtimeAsset = runtimeV2.models.find((model) => model.key === 'asset');
check(
  runtimeV2.version === 2 && runtimeAsset?.fields.some((field) => field.key === 'remark'),
  'runtime v2 includes additive field',
);

const oldAsset1AfterUpgrade = (await call(token, 'GET', `${recordPath('asset')}/${asset1.id}`)).data;
const oldAsset2AfterUpgrade = (await call(token, 'GET', `${recordPath('asset')}/${asset2.id}`)).data;
const allAssetsAfterUpgrade = (await call(token, 'GET', withQuery(recordPath('asset'), { page: 1, pageSize: 50 })))
  .data;
check(
  allAssetsAfterUpgrade.total === 2 &&
    oldAsset1AfterUpgrade.values.asset_code === assetCode1 &&
    oldAsset1AfterUpgrade.values.status === 'retired' &&
    oldAsset1AfterUpgrade.values.remark === null &&
    oldAsset2AfterUpgrade.values.asset_code === assetCode2 &&
    oldAsset2AfterUpgrade.values.status === 'idle',
  'upgrade keeps old records intact with null for new optional field',
);

const releasesV2 = (await call(token, 'GET', `${appPath}/releases`)).data;
check(
  releasesV2.length === 2 &&
    releasesV2.some((release) => release.version === 1) &&
    releasesV2.some((release) => release.version === 2),
  'release history keeps v1 and v2',
);

const restoredV1 = (
  await call(token, 'POST', `${appPath}/releases/1/activate`, {
    expectedRevision: publishedV2.revision,
  })
).data;
const runtimeV1Again = (await call(token, 'GET', `${appPath}/runtime`)).data;
check(
  restoredV1.activeVersion === 1 &&
    runtimeV1Again.version === 1 &&
    !runtimeV1Again.models.find((model) => model.key === 'asset')?.fields.some((field) => field.key === 'remark'),
  'compatible v1 reactivation restores the runtime definition',
);
const restoredV2 = (
  await call(token, 'POST', `${appPath}/releases/2/activate`, {
    expectedRevision: restoredV1.revision,
  })
).data;
check(restoredV2.activeVersion === 2, 'reactivating v2 retains the published definition');

// 5. 导出包、导入新逻辑键、重发布且不拷贝记录
const pkg = (await call(token, 'GET', `${appPath}/package`)).data;
check(
  pkg.format === 'zenith-app-builder' &&
    pkg.version === 2 &&
    pkg.key === appKey &&
    pkg.definition.schemaVersion === 2 &&
    pkg.definition.models.length === 2 &&
    pkg.definition.models.find((model) => model.key === 'asset')?.fields.some((field) => field.key === 'remark'),
  'exportPackage returns canonical V2 package',
);

const imported = (
  await call(token, 'POST', `${appBase}/import`, {
    key: copyKey,
    name: `QA 应用台账副本 ${suffix}`,
    package: pkg,
  })
).data;
check(
  imported.key === copyKey && imported.activeVersion === null && imported.draft.models.length === 2,
  'importPackage creates new app under independent logical key',
);

const importedPublished = (
  await call(token, 'POST', `${appBase}/${imported.id}/publish`, {
    expectedRevision: imported.revision,
  })
).data;
check(importedPublished.activeVersion === 1, 'imported app republishes under new key');

const copiedRecords = (
  await call(token, 'GET', withQuery(`${appBase}/${imported.id}/models/asset/records`, { page: 1, pageSize: 10 }))
).data;
check(copiedRecords.total === 0 && copiedRecords.list.length === 0, 'import does not copy source records');

// 6. 应用列表与审计
const appList = (await call(token, 'GET', withQuery(appBase, { page: 1, pageSize: 20, search: appKey }))).data;
check(
  appList.list.some((app) => app.id === appId && app.key === appKey),
  'app list search finds fixture app',
);

const audit = (await call(token, 'GET', withQuery(`${appPath}/audit`, { page: 1, pageSize: 100 }))).data;
const auditEvents = new Set(audit.list.map((entry) => entry.event));
check(
  audit.total > 0 &&
    audit.list.every((entry) => entry.model === null || typeof entry.model === 'string') &&
    auditEvents.has('app.created') &&
    auditEvents.has('app.release.published'),
  'audit list records app and release events',
);

const { verifyAppBuilderDelivery } = await import('./verify-app-builder-delivery.mjs');
await verifyAppBuilderDelivery({
  call,
  expectRejected,
  check,
  token,
  appPath,
  targetPath: `${appBase}/${imported.id}`,
  previousPackage: pkg,
  suffix,
});
const { verifyAppBuilderExtensions } = await import('./verify-app-builder-extensions.mjs');
await verifyAppBuilderExtensions({
  call,
  expectRejected,
  check,
  token,
  approver,
  appPath,
  recordPath,
  assetId: asset2.id,
  suffix,
});
const { verifyAppBuilderActions } = await import('./verify-app-builder-actions.mjs');
await verifyAppBuilderActions({
  call,
  expectRejected,
  check,
  token,
  requesterRoles: requester.roles,
  approver,
  approverRoles: approver.roles,
  prefix,
  suffix,
  idempotencyKeyFor: (path) => nextIdempotencyKey(path),
});
const { verifyAppBuilderPhase4 } = await import('./verify-app-builder-phase4.mjs');
await verifyAppBuilderPhase4({
  call,
  expectRejected,
  check,
  token,
  requester,
  approver,
  prefix,
  suffix,
});
console.log(`ALL PASS (${passed}) appId=${appId} key=${appKey} copyKey=${copyKey}`);
