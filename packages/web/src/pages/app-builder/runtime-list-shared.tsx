import { FilterSelect, KeywordInput } from '@/components/search-filters';
import { createLabelOptionsFromMap } from '@zenith/shared/core';
import type { AppBuilderField, AppBuilderView } from '@zenith/shared/app-builder';

const BOOLEAN_FILTER_OPTIONS = createLabelOptionsFromMap({ true: '是', false: '否' });

export interface RuntimeSearchParams {
  keyword: string;
  filters: Record<string, string>;
  sortField: string;
  sortDirection: '' | 'asc' | 'desc';
}

export function defaultRuntimeSearch(view: AppBuilderView | undefined): RuntimeSearchParams {
  return {
    keyword: '',
    filters: {},
    sortField: view?.sort?.field ?? '',
    sortDirection: view?.sort?.direction ?? '',
  };
}

export function encodeRuntimeFilters(filters: Record<string, string>, fields: AppBuilderField[]): string {
  const result: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(filters)) {
    if (raw === undefined || raw === '') continue;
    const field = fields.find((item) => item.key === key);
    if (!field) continue;
    if (field.type === 'boolean') {
      if (raw === 'true' || raw === 'false') result[key] = raw === 'true';
    } else if (field.type === 'integer' || field.type === 'relation') {
      const value = Number(raw);
      if (Number.isFinite(value)) result[key] = Math.trunc(value);
    } else if (field.type === 'decimal') {
      if (/^-?\d{1,18}(?:\.\d{1,6})?$/.test(raw.trim())) result[key] = raw.trim();
    } else if (field.type === 'date') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) result[key] = raw.trim();
    } else if (field.type === 'text') {
      result[key] = { contains: raw };
    } else {
      result[key] = raw;
    }
  }
  return Object.keys(result).length > 0 ? JSON.stringify(result) : '';
}

export function FilterFieldControl({
  field,
  value,
  onChange,
}: Readonly<{
  field: AppBuilderField;
  value: string;
  onChange: (value: string) => void;
}>) {
  const label = field.label || field.key;
  if (field.type === 'boolean') {
    return (
      <FilterSelect
        placeholder={`全部${label}`}
        value={value || undefined}
        onChange={(next) => onChange(next ?? '')}
        items={BOOLEAN_FILTER_OPTIONS}
        width={140}
      />
    );
  }
  if (field.type === 'enum') {
    return (
      <FilterSelect
        placeholder={`全部${label}`}
        value={value || undefined}
        onChange={(next) => onChange(next ?? '')}
        items={(field.options ?? []).map((option) => ({ value: option, label: option }))}
        width={140}
      />
    );
  }
  return (
    <KeywordInput
      value={value}
      width={field.type === 'text' ? 170 : 150}
      placeholder={field.type === 'date' ? `${label} YYYY-MM-DD` : field.type === 'text' ? `包含${label}` : label}
      onChange={onChange}
    />
  );
}
