import { describe, expect, it } from 'vitest';
import {
  appBuilderFieldTypeSpec,
  collectAppBuilderActionApprovalProtection,
  evaluateAppBuilderActionCondition,
  matchesAppBuilderTypeSpec,
  parseAppBuilderActionInputValue,
  validateActionConditionValue,
} from './action-rules';
import { compileAppBuilderDefinition } from './definition-compiler';
import type { AppBuilderDefinition } from './definition';

function transferDefinition(): AppBuilderDefinition {
  const allOperations = ['read', 'create', 'update', 'archive', 'export', 'approve'] as const;
  return {
    schemaVersion: 2,
    models: [
      {
        key: 'device',
        label: '设备',
        fields: [
          { key: 'code', label: '编号', type: 'text', required: true, unique: true },
          { key: 'owner', label: '归属', type: 'text' },
          { key: 'status', label: '状态', type: 'enum', options: ['active', 'transferred'], required: true },
          { key: 'note', label: '备注', type: 'text' },
          { key: 'last_transfer', label: '最近调拨', type: 'relation', targetModel: 'transfer' },
        ],
        views: [{ key: 'main', label: '全部', columns: ['code', 'owner', 'status'], filters: ['status'] }],
        policies: [
          {
            role: 'admin',
            scope: 'all',
            operations: [...allOperations],
            readFields: ['code', 'owner', 'status', 'note', 'last_transfer'],
            writeFields: ['code', 'owner', 'status', 'note', 'last_transfer'],
          },
        ],
        actions: [
          {
            key: 'transfer',
            label: '设备调拨',
            mode: 'ledger',
            inputs: [
              { key: 'destination', label: '调拨目的地', type: 'text', required: true },
              { key: 'reason', label: '调拨原因', type: 'text' },
            ],
            steps: [
              {
                key: 'update_device',
                kind: 'update',
                target: { kind: 'main' },
                values: {
                  owner: { kind: 'input', key: 'destination' },
                  status: { kind: 'literal', value: 'transferred' },
                },
              },
              {
                key: 'create_transfer',
                kind: 'create',
                model: 'transfer',
                values: {
                  transfer_no: { kind: 'main_field', field: 'code' },
                  device: { kind: 'main_record' },
                  destination: { kind: 'input', key: 'destination' },
                  reason: { kind: 'input', key: 'reason' },
                },
              },
              {
                key: 'link_transfer',
                kind: 'relate',
                source: { kind: 'main' },
                field: 'last_transfer',
                target: { kind: 'step', step: 'create_transfer' },
              },
              {
                key: 'update_note',
                kind: 'update',
                target: { kind: 'main' },
                when: [{ source: 'input', key: 'reason', operator: 'is_not_empty' }],
                values: { note: { kind: 'input', key: 'reason' } },
              },
            ],
          },
          {
            key: 'edit_note',
            label: '修改备注',
            mode: 'immediate',
            inputs: [{ key: 'note', label: '备注', type: 'text', required: true }],
            steps: [
              {
                key: 'update_code',
                kind: 'update',
                target: { kind: 'main' },
                values: { code: { kind: 'input', key: 'note' } },
              },
            ],
          },
        ],
      },
      {
        key: 'transfer',
        label: '调拨记录',
        fields: [
          { key: 'transfer_no', label: '调拨单号', type: 'text', required: true, unique: true },
          { key: 'device', label: '设备', type: 'relation', targetModel: 'device', required: true },
          { key: 'destination', label: '目的地', type: 'text', required: true },
          { key: 'reason', label: '原因', type: 'text' },
        ],
        views: [{ key: 'main', label: '全部', columns: ['transfer_no', 'destination'], filters: [] }],
        policies: [
          {
            role: 'admin',
            scope: 'all',
            operations: [...allOperations],
            readFields: ['transfer_no', 'device', 'destination', 'reason'],
            writeFields: ['transfer_no', 'device', 'destination', 'reason'],
          },
        ],
        actions: [],
      },
    ],
    forms: [
      {
        key: 'device_transfer',
        label: '设备调拨',
        model: 'device',
        operation: 'action',
        actionKey: 'transfer',
        roles: ['admin'],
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
        viewKey: 'main',
        actionFormKeys: ['device_transfer'],
      },
      {
        key: 'transfer_list',
        label: '调拨记录',
        component: 'list',
        model: 'transfer',
        viewKey: 'main',
      },
    ],
    navigation: [{ key: 'nav_device', label: '设备', pageKey: 'device_list' }],
    home: { defaultPageKey: 'device_list', roleEntries: [] },
  };
}

function issuesOf(definition: AppBuilderDefinition) {
  const result = compileAppBuilderDefinition(definition);
  if (result.ok) return [];
  return result.issues.map((issue) => `${issue.path}:${issue.code}`);
}

describe('app-builder compiler action orchestration validation', () => {
  it('accepts typed inputs, conditions, create/update/relate steps and bound action forms', () => {
    const result = compileAppBuilderDefinition(transferDefinition());
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it('validates action mode workflow binding requirements', () => {
    const missing = transferDefinition();
    missing.models[0]!.actions[0]!.mode = 'workflow';
    expect(issuesOf(missing)).toContain('models[0].actions[0].workflowDefinitionId:workflow_definition_required');
    const unexpected = transferDefinition();
    unexpected.models[0]!.actions[0]!.workflowDefinitionId = 7;
    expect(issuesOf(unexpected)).toContain('models[0].actions[0].workflowDefinitionId:workflow_definition_not_allowed');
    const bound = transferDefinition();
    bound.models[0]!.actions[0]!.mode = 'workflow';
    bound.models[0]!.actions[0]!.workflowDefinitionId = 7;
    expect(compileAppBuilderDefinition(bound).ok).toBe(true);
  });

  it('rejects unknown inputs, type mismatches and forward/conditional step references', () => {
    const def = transferDefinition();
    const action = def.models[0]!.actions[0]!;
    const update = action.steps[0]!;
    if (update.kind === 'update') {
      update.values.owner = { kind: 'input', key: 'missing_input' };
      update.values.status = { kind: 'input', key: 'destination' };
    }
    const issues = issuesOf(def);
    expect(issues).toContain('models[0].actions[0].steps[0].values.owner:unknown_action_step_input');
    expect(issues).toContain('models[0].actions[0].steps[0].values.status:action_step_value_type_mismatch');
    const forward = transferDefinition();
    const forwardRelate = forward.models[0]!.actions[0]!.steps[2]!;
    if (forwardRelate.kind === 'relate') {
      forwardRelate.target = { kind: 'step', step: 'missing_step' };
    }
    expect(issuesOf(forward)).toContain('models[0].actions[0].steps[2].target.step:unknown_action_step_reference');
    const conditional = transferDefinition();
    const createStep = conditional.models[0]!.actions[0]!.steps[1]!;
    if (createStep.kind === 'create') {
      createStep.when = [{ source: 'input', key: 'reason', operator: 'is_not_empty' }];
    }
    expect(issuesOf(conditional)).toContain(
      'models[0].actions[0].steps[2].target.step:action_step_conditional_reference',
    );
  });

  it('rejects invalid relation targets and missing field/operation permissions', () => {
    const badRelate = transferDefinition();
    const relate = badRelate.models[0]!.actions[0]!.steps[2]!;
    if (relate.kind === 'relate') {
      relate.field = 'note';
    }
    expect(issuesOf(badRelate)).toContain('models[0].actions[0].steps[2].field:action_relate_field_not_relation');
    const badTarget = transferDefinition();
    const targetRelate = badTarget.models[0]!.actions[0]!.steps[2]!;
    if (targetRelate.kind === 'relate') {
      targetRelate.target = { kind: 'input', key: 'missing_record' };
    }
    expect(issuesOf(badTarget)).toContain('models[0].actions[0].steps[2].target.key:unknown_action_step_input');
    const noPermission = transferDefinition();
    noPermission.models[1]!.policies[0]!.writeFields = ['transfer_no', 'device', 'destination'];
    expect(issuesOf(noPermission)).toContain('models[0].actions[0].steps[1]:action_permission_missing');
    const noApprove = transferDefinition();
    noApprove.models[1]!.policies[0]!.operations = ['read', 'create', 'update'];
    expect(issuesOf(noApprove)).toContain('models[0].actions[0].mode:action_approval_permission_missing');
  });

  it('rejects action forms missing required inputs or referencing undeclared inputs', () => {
    const def = transferDefinition();
    def.forms[0]!.fields = [
      { key: 'reason', label: '原因', order: 1, hidden: false, readOnly: false, required: false },
      { key: 'ghost', label: '幽灵', order: 2, hidden: false, readOnly: false, required: false },
    ];
    const issues = issuesOf(def);
    expect(issues).toContain('forms[0].fields:action_form_missing_input');
    expect(issues).toContain('forms[0].fields[1].key:unknown_form_action_input');
  });

  it('protects fields and archive operations of approval actions from immediate actions', () => {
    const def = transferDefinition();
    const action = def.models[0]!.actions[1]!;
    if (action.steps[0]!.kind === 'update') action.steps[0]!.values.owner = { kind: 'literal', value: 'x' };
    expect(issuesOf(def)).toContain('models[0].actions[1].steps[0].values.owner:action_field_protected_by_approval');
    const archive = transferDefinition();
    archive.models[0]!.actions[0]!.steps.push({ key: 'archive_main', kind: 'archive', target: { kind: 'main' } });
    archive.models[0]!.actions.push({
      key: 'archive_now',
      label: '立即归档',
      mode: 'immediate',
      inputs: [],
      steps: [{ key: 'archive', kind: 'archive', target: { kind: 'main' } }],
    });
    expect(issuesOf(archive)).toContain('models[0].actions[2].steps[0].target:action_archive_protected_by_approval');
  });
});

describe('app-builder action input and condition helpers', () => {
  it('parses typed inputs and validates defaults/literals', () => {
    expect(parseAppBuilderActionInputValue({ label: '原因', type: 'text' }, '损坏')).toEqual({
      ok: true,
      value: '损坏',
    });
    expect(parseAppBuilderActionInputValue({ label: '数量', type: 'integer' }, '12')).toEqual({
      ok: true,
      value: 12,
    });
    expect(parseAppBuilderActionInputValue({ label: '金额', type: 'decimal' }, '12.50')).toEqual({
      ok: true,
      value: '12.50',
    });
    expect(parseAppBuilderActionInputValue({ label: '日期', type: 'date' }, '2026-02-30').ok).toBe(false);
    expect(parseAppBuilderActionInputValue({ label: '状态', type: 'enum', options: ['a'] }, 'b').ok).toBe(false);
    expect(parseAppBuilderActionInputValue({ label: '记录', type: 'record', model: 'device' }, '9')).toEqual({
      ok: true,
      value: 9,
    });
    expect(matchesAppBuilderTypeSpec(appBuilderFieldTypeSpec({ type: 'integer' }), 1.5)).toBe(false);
    expect(matchesAppBuilderTypeSpec(appBuilderFieldTypeSpec({ type: 'integer' }), null)).toBe(true);
  });

  it('validates and evaluates deterministic conditions', () => {
    const spec = appBuilderFieldTypeSpec({ type: 'enum', options: ['active', 'done'] });
    expect(validateActionConditionValue(spec, 'in', ['active'])).toBeNull();
    expect(validateActionConditionValue(spec, 'gt', 'active')).toMatch(/不支持/);
    expect(validateActionConditionValue(spec, 'eq', 'missing')).toMatch(/类型/);
    expect(evaluateAppBuilderActionCondition(spec, { operator: 'eq' }, 'active', 'active')).toBe(true);
    expect(evaluateAppBuilderActionCondition(spec, { operator: 'in' }, 'done', ['active', 'done'])).toBe(true);
    expect(evaluateAppBuilderActionCondition(spec, { operator: 'is_empty' }, null, undefined)).toBe(true);
    expect(evaluateAppBuilderActionCondition(spec, { operator: 'is_not_empty' }, 'active', undefined)).toBe(true);
    const numberSpec = appBuilderFieldTypeSpec({ type: 'integer' });
    expect(evaluateAppBuilderActionCondition(numberSpec, { operator: 'gt' }, 3, 2)).toBe(true);
    expect(evaluateAppBuilderActionCondition(numberSpec, { operator: 'lte' }, 2, 2)).toBe(true);
  });

  it('derives approval protection across models and step references', () => {
    const definition = transferDefinition();
    const protection = collectAppBuilderActionApprovalProtection(definition.models);
    expect([...(protection.fields.get('device') ?? [])].sort()).toEqual(['last_transfer', 'note', 'owner', 'status']);
    expect([...(protection.fields.get('transfer') ?? [])]).toEqual([]);
    expect([...protection.archiveModels]).toEqual([]);
  });
});
