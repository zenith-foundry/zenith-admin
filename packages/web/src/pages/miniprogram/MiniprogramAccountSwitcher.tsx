import { Select } from '@douyinfe/semi-ui';
import { Smartphone } from 'lucide-react';
import type { MiniprogramAccountOption } from '@zenith/shared/miniprogram';

interface Props {
  accounts: MiniprogramAccountOption[];
  value: number | null;
  onChange: (id: number) => void;
  loading?: boolean;
}

/** 小程序管理模块顶部「当前小程序」切换器 */
export function MiniprogramAccountSwitcher({ accounts, value, onChange, loading }: Props) {
  return (
    <Select
      prefix={<Smartphone size={14} style={{ marginLeft: 8 }} />}
      loading={loading}
      value={value ?? undefined}
      onChange={(v) => onChange(v as number)}
      style={{ width: 220 }}
      optionList={accounts.map((a) => ({ label: a.name, value: a.id }))}
      placeholder="请选择小程序"
      filter
    />
  );
}

export default MiniprogramAccountSwitcher;
