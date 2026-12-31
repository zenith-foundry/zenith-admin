/* oxlint-disable react/only-export-components -- 编辑区共享纯函数与枚举选项控件同文件复用 */
import { useId, useState, type ReactNode } from 'react';
import { Button, Input, Typography } from '@douyinfe/semi-ui';
import { Plus, Trash2 } from 'lucide-react';
import { collectAppBuilderRoles, type AppBuilderDefinition, type AppBuilderModel } from '@zenith/shared/app-builder';
import { useAllRoles } from '@/hooks/queries/roles';
import { confirmDanger } from '@/utils/confirm';
import { parseOptionsText } from './definition-utils';

export function buildAppBuilderRoleOptions(
  roles: readonly { code: string; name: string }[],
  definition: AppBuilderDefinition,
) {
  const options = new Map<string, string>();
  for (const role of roles) options.set(role.code, `${role.name}（${role.code}）`);
  for (const role of collectAppBuilderRoles(definition)) {
    if (!options.has(role)) options.set(role, role);
  }
  return [...options].map(([value, label]) => ({ value, label }));
}

export function useAppBuilderRoleOptions(definition: AppBuilderDefinition) {
  const query = useAllRoles();
  return buildAppBuilderRoleOptions(query.data ?? [], definition);
}

export function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export function fieldOptions(model: AppBuilderModel) {
  return model.fields
    .filter((field) => field.key.trim() !== '')
    .map((field) => ({ value: field.key, label: `${field.label || field.key}（${field.key}）` }));
}

export function modelOptions(definition: AppBuilderDefinition, _currentKey: string) {
  return definition.models
    .filter((model) => model.key.trim() !== '')
    .map((model) => ({ value: model.key, label: `${model.label || model.key}（${model.key}）` }));
}

export function confirmRemove(title: string, content: string, onOk: () => void) {
  confirmDanger({ title, content, okText: '删除', onOk });
}

export function EditorModelSection({
  model,
  addLabel,
  onAdd,
  children,
}: Readonly<{ model: AppBuilderModel; addLabel: string; onAdd: () => void; children: ReactNode }>) {
  return (
    <section className="zx-panel app-builder-editor-section">
      <header className="app-builder-section-head">
        <h3 className="app-builder-section-title">
          {model.label || '未命名模型'}
          {model.key && (
            <Typography.Text type="tertiary" size="small">
              {model.key}
            </Typography.Text>
          )}
        </h3>
        <Button size="small" theme="light" icon={<Plus size={14} />} onClick={onAdd}>
          {addLabel}
        </Button>
      </header>
      {children}
    </section>
  );
}

export function EditorField({
  label,
  children,
}: Readonly<{ label: string; children: (labelId: string) => ReactNode }>) {
  const labelId = useId();
  return (
    <div className="app-builder-editor-field">
      <span className="app-builder-editor-label" id={labelId}>
        {label}
      </span>
      {children(labelId)}
    </div>
  );
}

export function EditorRemoveButton({ label, onClick }: Readonly<{ label: string; onClick: () => void }>) {
  return (
    <Button
      theme="borderless"
      type="danger"
      icon={<Trash2 size={14} />}
      aria-label={label}
      title={label}
      onClick={onClick}
    />
  );
}

export function EnumOptionsInput({
  value,
  onChange,
  labelId,
}: Readonly<{ value: string[]; onChange: (options: string[]) => void; labelId: string }>) {
  const [text, setText] = useState(() => value.join(', '));
  return (
    <Input
      value={text}
      aria-labelledby={labelId}
      placeholder="枚举选项，使用逗号分隔，如 启用, 停用"
      onChange={(next) => {
        setText(next);
        onChange(parseOptionsText(next));
      }}
    />
  );
}
