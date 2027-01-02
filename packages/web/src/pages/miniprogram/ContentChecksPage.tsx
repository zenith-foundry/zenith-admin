import { miniprogramContentCheckSortFields } from '@zenith/shared/miniprogram';
import { useServerTableSort } from '@/utils/table-columns';
import { Button, Form, Tag } from '@douyinfe/semi-ui';
import {
  MINIPROGRAM_CONTENT_CHECK_RESULT_LABELS,
  MINIPROGRAM_CONTENT_CHECK_TARGET_LABELS,
  miniprogramContentCheckContract,
  type MediaCheckMiniprogramContentInput,
  type MiniprogramContentCheck,
  type MiniprogramContentCheckResult,
  type MiniprogramContentCheckTargetType,
  type TextCheckMiniprogramContentInput,
} from '@zenith/shared/miniprogram';
import { usePermission } from '@/hooks/usePermission';
import { useEditModal } from '@/hooks/useEditModal';
import { useListPage } from '@/hooks/useListPage';
import { useRecoverableCommand } from '@/hooks/queries/commands';
import { EditFormModal } from '@/components/EditFormModal';
import { ListSearchToolbar } from '@/components/list-page';
import ConfigurableTable from '@/components/ConfigurableTable';
import { EMPTY_PLACEHOLDER, dateTimeColumn, renderEllipsis } from '@/utils/table-columns';
import {
  useMiniprogramContentCheckList,
  useSaveMiniprogramMediaCheck,
  useSaveMiniprogramTextCheck,
} from '@/hooks/queries/miniprogram-content';
import { useMiniprogramAccounts } from './useMiniprogramAccounts';
import { MiniprogramAccountRequiredBanner } from './MiniprogramAccountRequiredBanner';
import { MiniprogramAccountSwitcher } from './MiniprogramAccountSwitcher';

const RESULT_TAG_COLOR: Record<MiniprogramContentCheckResult, 'blue' | 'green' | 'orange' | 'red' | 'grey'> = {
  pending: 'blue',
  pass: 'green',
  review: 'orange',
  risky: 'red',
  failed: 'grey',
};

const MEDIA_TYPE_OPTIONS = [
  { value: 1, label: '图片' },
  { value: 2, label: '音频' },
  { value: 3, label: '视频' },
];

type TextFormValues = { openid: string; content: string; scene: number };
type MediaFormValues = { openid: string; mediaUrl: string; mediaType: number; scene: number };

export default function ContentChecksPage() {
  const { hasPermission: can } = usePermission();
  const { accounts, currentId, setCurrentId, loading: accountsLoading } = useMiniprogramAccounts();
  const { sort, sortColumn, changeSort } = useServerTableSort(miniprogramContentCheckSortFields, { urlKey: 'list' });
  const page = useListPage({
    extraQuery: sort,
    urlKey: 'list',
    contract: miniprogramContentCheckContract,
    resetKey: currentId,
    useList: useMiniprogramContentCheckList,
    params: { accountId: currentId ?? 0 },
    enabled: !!currentId,
  });
  const { tableProps } = page;

  useRecoverableCommand(miniprogramContentCheckContract.textCheck);
  useRecoverableCommand(miniprogramContentCheckContract.mediaCheck);

  const textModal = useEditModal<MiniprogramContentCheck, TextFormValues, TextCheckMiniprogramContentInput>({
    title: '文本检测',
    save: useSaveMiniprogramTextCheck(),
    defaults: { openid: '', content: '', scene: 1 },
    beforeSave: (values) => ({
      accountId: currentId ?? 0,
      openid: values.openid.trim(),
      content: values.content,
      scene: values.scene ?? 1,
    }),
    successMessage: () => '文本检测完成',
    labelWidth: 120,
  });

  const mediaModal = useEditModal<MiniprogramContentCheck, MediaFormValues, MediaCheckMiniprogramContentInput>({
    title: '媒体检测',
    save: useSaveMiniprogramMediaCheck(),
    defaults: { openid: '', mediaUrl: '', mediaType: 1, scene: 1 },
    beforeSave: (values) => ({
      accountId: currentId ?? 0,
      openid: values.openid.trim(),
      mediaUrl: values.mediaUrl.trim(),
      mediaType: values.mediaType ?? 1,
      scene: values.scene ?? 1,
    }),
    successMessage: () => '已提交异步检测，结果将通过消息推送回写',
    labelWidth: 120,
  });

  const columns = [
    {
      title: '类型',
      dataIndex: 'targetType',
      width: 90,
      render: (v: MiniprogramContentCheckTargetType) => (
        <Tag color="blue" type="light">
          {MINIPROGRAM_CONTENT_CHECK_TARGET_LABELS[v]}
        </Tag>
      ),
    },
    { title: 'openid', dataIndex: 'openid', width: 200, render: renderEllipsis },
    {
      title: '检测内容 / 媒体地址',
      dataIndex: 'content',
      minWidth: 240,
      render: (_: unknown, record: MiniprogramContentCheck) =>
        renderEllipsis(record.content || record.mediaUrl || EMPTY_PLACEHOLDER),
    },
    {
      title: '结果',
      dataIndex: 'result',
      width: 110,
      render: (v: MiniprogramContentCheckResult) => (
        <Tag color={RESULT_TAG_COLOR[v]} type="light">
          {MINIPROGRAM_CONTENT_CHECK_RESULT_LABELS[v]}
        </Tag>
      ),
    },
    {
      title: '命中标签',
      dataIndex: 'label',
      width: 90,
      align: 'center' as const,
      render: (v: number | null, record: MiniprogramContentCheck) =>
        (record.result === 'risky' || record.result === 'review') && v != null ? String(v) : EMPTY_PLACEHOLDER,
    },
    { title: 'Trace ID', dataIndex: 'traceId', width: 200, render: renderEllipsis },
    { ...dateTimeColumn('创建时间', 'createdAt'), ...sortColumn('createdAt') },
  ];

  return (
    <div className="page-container">
      <ListSearchToolbar
        page={page}
        filters={['keyword', 'targetType', 'result', ['startTime', 'endTime']]}
        extraFilters={
          <MiniprogramAccountSwitcher
            accounts={accounts}
            value={currentId}
            onChange={setCurrentId}
            loading={accountsLoading}
          />
        }
        actions={
          <>
            {can('miniprogram:content:check') && (
              <>
                <Button disabled={!currentId} onClick={textModal.openCreate}>
                  文本检测
                </Button>
                <Button disabled={!currentId} onClick={mediaModal.openCreate}>
                  媒体检测
                </Button>
              </>
            )}
          </>
        }
        filterTitle="内容安全筛选"
      />

      <MiniprogramAccountRequiredBanner loading={accountsLoading} accountCount={accounts.length} />

      <ConfigurableTable columns={columns} onChange={(change) => changeSort(change, page.resetPage)} {...tableProps} />

      <EditFormModal modal={textModal} width={620}>
        <Form.Input
          field="openid"
          label="用户 openid"
          placeholder="发起检测用户的 openid"
          rules={[{ required: true, message: '请输入 openid' }]}
        />
        <Form.TextArea
          field="content"
          label="检测文本"
          rows={5}
          placeholder="请输入需要检测的文本内容（最多 5000 字）"
          rules={[{ required: true, message: '请输入检测内容' }]}
        />
        <Form.InputNumber field="scene" label="场景值" min={1} max={4} style={{ width: '100%' }} />
      </EditFormModal>

      <EditFormModal modal={mediaModal} width={620}>
        <Form.Input
          field="openid"
          label="用户 openid"
          placeholder="发起检测用户的 openid"
          rules={[{ required: true, message: '请输入 openid' }]}
        />
        <Form.Select
          field="mediaType"
          label="媒体类型"
          style={{ width: '100%' }}
          optionList={MEDIA_TYPE_OPTIONS}
          placeholder="请选择媒体类型"
        />
        <Form.Input
          field="mediaUrl"
          label="媒体地址"
          placeholder="可公网访问的图片 / 音频 / 视频 URL"
          rules={[{ required: true, message: '请输入媒体地址' }]}
        />
        <Form.InputNumber field="scene" label="场景值" min={1} max={4} style={{ width: '100%' }} />
      </EditFormModal>
    </div>
  );
}
