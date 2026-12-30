/* oxlint-disable react/only-export-components -- 编辑区共享纯函数与枚举选项控件同文件复用 */
import { useState } from 'react';
import { Input } from '@douyinfe/semi-ui';
import type { AppBuilderDefinition, AppBuilderModel } from '@zenith/shared/app-builder';
import { confirmDanger } from '@/utils/confirm';
import { parseOptionsText } from './definition-utils';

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

export function EnumOptionsInput({
  value,
  onChange,
}: Readonly<{ value: string[]; onChange: (options: string[]) => void }>) {
  const [text, setText] = useState(() => value.join(', '));
  return (
    <Input
      value={text}
      placeholder="枚举选项，使用逗号分隔，如 启用, 停用"
      onChange={(next) => {
        setText(next);
        onChange(parseOptionsText(next));
      }}
    />
  );
}
