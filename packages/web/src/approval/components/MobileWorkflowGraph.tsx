import { lazy, Suspense, useState, useTransition } from 'react';
import { Button } from '@douyinfe/semi-ui';
import { Workflow } from 'lucide-react';
import type { MobileWorkflowGraphProps } from './MobileWorkflowGraphSheet';

const MobileWorkflowGraphSheet = lazy(() => import('./MobileWorkflowGraphSheet'));

export default function MobileWorkflowGraph({
  label = '流程图',
  ...graph
}: Readonly<MobileWorkflowGraphProps & { label?: string }>) {
  const [sheet, setSheet] = useState<'unloaded' | 'open' | 'closed'>('unloaded');
  const [loading, startTransition] = useTransition();

  return (
    <>
      <Button
        theme="borderless"
        size="small"
        icon={<Workflow size={16} />}
        loading={loading}
        onClick={() => startTransition(() => setSheet('open'))}
        aria-label="查看流程图"
      >
        {label}
      </Button>
      <Suspense fallback={null}>
        {sheet !== 'unloaded' && (
          <MobileWorkflowGraphSheet {...graph} visible={sheet === 'open'} onClose={() => setSheet('closed')} />
        )}
      </Suspense>
    </>
  );
}
