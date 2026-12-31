import { Button, Input, Select, Typography } from '@douyinfe/semi-ui';
import { Plus } from 'lucide-react';
import { EditorField, EditorRemoveButton } from './editor-shared';
import type { AppBuilderBackfill, AppBuilderDefinition, AppBuilderMigrationPlan } from '@zenith/shared/app-builder';

export function MigrationSteps({
  plan,
  backfills = [],
}: Readonly<{
  plan: AppBuilderMigrationPlan;
  backfills?: readonly AppBuilderBackfill[];
}>) {
  const values = new Map(backfills.map((fill) => [`${fill.model}.${fill.field}`, fill.value]));
  return (
    <ul>
      {plan.steps.map((step) => {
        const fill = values.get(`${step.model}.${step.field ?? ''}`);
        return (
          <li key={`${step.kind}.${step.model}.${step.field ?? ''}`}>
            {step.description}（模型共有 {step.affectedRows} 条记录）
            {fill !== undefined && (
              <div>
                回填值 <Typography.Text code>{fill === null ? '空值' : String(fill)}</Typography.Text>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export default function MigrationEditor({
  definition,
  backfills,
  plan,
  onChange,
}: Readonly<{
  definition: AppBuilderDefinition;
  backfills: readonly AppBuilderBackfill[];
  plan?: AppBuilderMigrationPlan;
  onChange: (backfills: AppBuilderBackfill[]) => void;
}>) {
  const fields = definition.models.flatMap((model) =>
    model.fields.map((field) => ({ model, field, key: `${model.key}.${field.key}` })),
  );
  const options = fields.map(({ key, model, field }) => ({ value: key, label: `${model.label} / ${field.label}` }));
  const used = new Set(backfills.map(({ model, field }) => `${model}.${field}`));
  const next = fields.find(({ key }) => !used.has(key));
  return (
    <section className="zx-panel app-builder-editor-section">
      <header className="app-builder-section-head">
        <h3 className="app-builder-section-title">结构迁移</h3>
        <Button
          size="small"
          theme="light"
          icon={<Plus size={14} />}
          disabled={!next}
          onClick={() => {
            if (next) onChange([...backfills, { model: next.model.key, field: next.field.key, value: '' }]);
          }}
        >
          添加回填
        </Button>
      </header>
      {backfills.map((item, index) => {
        const update = (patch: Partial<AppBuilderBackfill>) =>
          onChange(backfills.map((value, i) => (i === index ? { ...value, ...patch } : value)));
        const target = fields.find(({ key }) => key === `${item.model}.${item.field}`);
        return (
          <div key={index} className="app-builder-edit-row">
            <div className="app-builder-edit-grid app-builder-edit-grid--backfills">
              <EditorField label="回填字段">
                {(labelId) => (
                  <Select
                    aria-labelledby={labelId}
                    filter
                    value={`${item.model}.${item.field}`}
                    optionList={options}
                    onChange={(key) => {
                      const selected = fields.find((entry) => entry.key === key);
                      if (selected) update({ model: selected.model.key, field: selected.field.key, value: '' });
                    }}
                  />
                )}
              </EditorField>
              <EditorField label="回填方式">
                {(labelId) => (
                  <Select
                    aria-labelledby={labelId}
                    value={item.value === null ? 'clear' : item.replace ? 'replace' : 'missing'}
                    optionList={[
                      { value: 'missing', label: '回填空值' },
                      { value: 'replace', label: '替换所有值' },
                      { value: 'clear', label: '清空所有值' },
                    ]}
                    onChange={(mode) =>
                      update({ replace: mode !== 'missing', value: mode === 'clear' ? null : (item.value ?? '') })
                    }
                  />
                )}
              </EditorField>
              <EditorField label="回填值">
                {(labelId) =>
                  target?.field.type === 'boolean' ? (
                    <Select
                      aria-labelledby={labelId}
                      disabled={item.value === null}
                      value={typeof item.value === 'boolean' ? String(item.value) : undefined}
                      optionList={[
                        { value: 'true', label: '是' },
                        { value: 'false', label: '否' },
                      ]}
                      onChange={(value) => update({ value: value === 'true' })}
                    />
                  ) : (
                    <Input
                      aria-labelledby={labelId}
                      disabled={item.value === null}
                      value={item.value === null ? '' : String(item.value)}
                      onChange={(value) => update({ value })}
                    />
                  )
                }
              </EditorField>
            </div>
            <EditorRemoveButton label="删除回填" onClick={() => onChange(backfills.filter((_, i) => i !== index))} />
          </div>
        );
      })}
      {plan && <MigrationSteps plan={plan} backfills={backfills} />}
    </section>
  );
}
