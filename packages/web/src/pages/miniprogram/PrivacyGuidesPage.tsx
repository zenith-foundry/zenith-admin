import { miniprogramPrivacyGuideSortFields } from '@zenith/shared/miniprogram';
import { useServerTableSort } from '@/utils/table-columns';
import { Form, Tag, Toast } from '@douyinfe/semi-ui';
import {
  miniprogramPrivacyGuideContract,
  type CreateMiniprogramPrivacyGuideInput,
  type MiniprogramPrivacyGuideListItem,
} from '@zenith/shared/miniprogram';
import { usePermission } from '@/hooks/usePermission';
import { useEditModal } from '@/hooks/useEditModal';
import { useListPage } from '@/hooks/useListPage';
import { EditFormModal } from '@/components/EditFormModal';
import { FormMarkdownEditor } from '@/components/MarkdownEditorField';
import { ListSearchToolbar, useCrudOperationColumn } from '@/components/list-page';
import { CreateButton } from '@/components/toolbar-controls';
import ConfigurableTable from '@/components/ConfigurableTable';
import { createdAtColumn, overflowTagColumn, renderEllipsis } from '@/utils/table-columns';
import { abortSubmit } from '@/lib/abort-submit';
import {
  useDeleteMiniprogramPrivacyGuides,
  useMiniprogramPrivacyGuideDetail,
  useMiniprogramPrivacyGuideList,
  usePublishMiniprogramPrivacyGuide,
  useSaveMiniprogramPrivacyGuide,
} from '@/hooks/queries/miniprogram-privacy';
import { useMiniprogramAccounts } from './useMiniprogramAccounts';
import { MiniprogramAccountRequiredBanner } from './MiniprogramAccountRequiredBanner';
import { MiniprogramAccountSwitcher } from './MiniprogramAccountSwitcher';

type PrivacyGuideFormValues = {
  title: string;
  content: string;
  collectedText: string;
  contactInfo?: string;
};

type CollectedItem = { key: string; label: string; purpose: string };

function parseCollectedText(text: string): CollectedItem[] {
  const items: CollectedItem[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split('|').map((part) => part.trim());
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
      Toast.warning(`信息收集项格式应为 key|展示名|用途：${line}`);
      abortSubmit('validation');
    }
    items.push({ key: parts[0], label: parts[1], purpose: parts[2] });
  }
  return items;
}

function formatCollectedText(items: CollectedItem[]): string {
  return items.map((item) => `${item.key}|${item.label}|${item.purpose}`).join('\n');
}

export default function PrivacyGuidesPage() {
  const { hasPermission: can } = usePermission();
  const { accounts, currentId, setCurrentId, loading: accountsLoading } = useMiniprogramAccounts();
  const { sort, sortColumn, changeSort } = useServerTableSort(miniprogramPrivacyGuideSortFields, { urlKey: 'list' });
  const page = useListPage({
    extraQuery: sort,
    urlKey: 'list',
    contract: miniprogramPrivacyGuideContract,
    resetKey: currentId,
    useList: useMiniprogramPrivacyGuideList,
    params: { accountId: currentId ?? 0 },
    enabled: !!currentId,
  });
  const { tableProps } = page;

  const saveMutation = useSaveMiniprogramPrivacyGuide();
  const modal = useEditModal<
    MiniprogramPrivacyGuideListItem & { content?: string },
    PrivacyGuideFormValues,
    Partial<CreateMiniprogramPrivacyGuideInput>
  >({
    entityName: '隐私指引',
    save: saveMutation,
    useDetail: useMiniprogramPrivacyGuideDetail,
    defaults: { title: '', content: '', collectedText: '', contactInfo: '' },
    toValues: (record) => ({
      title: record.title,
      content: record.content ?? '',
      collectedText: formatCollectedText(record.collectedItems),
      contactInfo: record.contactInfo ?? '',
    }),
    beforeSave: (values) => ({
      accountId: currentId ?? 0,
      title: values.title.trim(),
      content: values.content,
      collectedItems: parseCollectedText(values.collectedText ?? ''),
      contactInfo: values.contactInfo?.trim() || undefined,
    }),
    successMessage: () => '隐私指引已保存',
    labelWidth: 100,
  });

  const deleteMutation = useDeleteMiniprogramPrivacyGuides();
  const publishMutation = usePublishMiniprogramPrivacyGuide();

  const handlePublish = async (record: MiniprogramPrivacyGuideListItem) => {
    const data = await publishMutation.mutateAsync({ params: { id: record.id } });
    Toast.success(`隐私指引 v${data.version} 已发布`);
  };

  const operationColumn = useCrudOperationColumn<MiniprogramPrivacyGuideListItem>({
    permission: 'miniprogram:privacy',
    edit: modal,
    remove: deleteMutation,
    hidden: {
      edit: (record) => record.published,
      remove: (record) => record.published,
    },
    extra: (record) => [
      {
        key: 'publish',
        label: '发布',
        hidden: !can('miniprogram:privacy:publish') || record.published,
        onClick: () => void handlePublish(record),
      },
    ],
    title: (record) => `确定要删除隐私指引 v${record.version}？`,
    content: '删除后不可恢复，已发布版本需先发布其他版本后再删除。',
    width: 200,
    desktopInlineKeys: ['publish', 'edit'],
    menuAriaLabel: '隐私指引操作',
  });

  const columns = [
    { title: '版本', dataIndex: 'version', width: 80, render: (v: number) => `v${v}`, ...sortColumn('version') },
    { title: '标题', dataIndex: 'title', minWidth: 180, render: renderEllipsis },
    {
      title: '状态',
      dataIndex: 'published',
      width: 100,
      render: (published: boolean) => (
        <Tag color={published ? 'green' : 'grey'} type="light">
          {published ? '已发布' : '草稿'}
        </Tag>
      ),
    },
    overflowTagColumn<MiniprogramPrivacyGuideListItem>({
      title: '收集信息项',
      dataIndex: 'collectedItems',
      width: 220,
      contentWidth: '100%',
      getItems: (_value, record) => record.collectedItems.map(({ key, label }) => ({ key, label })),
    }),
    { title: '联系方式', dataIndex: 'contactInfo', width: 180, render: renderEllipsis },
    createdAtColumn,
    operationColumn,
  ];

  return (
    <div className="page-container">
      <ListSearchToolbar
        page={page}
        filters={['keyword', 'published']}
        extraFilters={
          <MiniprogramAccountSwitcher
            accounts={accounts}
            value={currentId}
            onChange={setCurrentId}
            loading={accountsLoading}
          />
        }
        create={
          <CreateButton permission="miniprogram:privacy:create" disabled={!currentId} onClick={modal.openCreate} />
        }
        filterTitle="隐私指引筛选"
      />

      <MiniprogramAccountRequiredBanner loading={accountsLoading} accountCount={accounts.length} />

      <ConfigurableTable columns={columns} onChange={(change) => changeSort(change, page.resetPage)} {...tableProps} />

      <EditFormModal modal={modal} width={960}>
        <Form.Input
          field="title"
          label="标题"
          placeholder="例如 用户隐私保护指引"
          rules={[{ required: true, message: '请输入标题' }]}
        />
        <FormMarkdownEditor
          field="content"
          label="指引正文"
          height={300}
          placeholder={
            '使用 Markdown 编写隐私指引内容...\n\n## 信息收集\n我们仅在您主动授权时收集以下信息：\n- 手机号：用于会员登录与账号绑定'
          }
          rules={[{ required: true, message: '请输入隐私指引内容' }]}
        />
        <Form.TextArea
          field="collectedText"
          label="信息收集项"
          rows={4}
          placeholder={'每行一个：key|展示名|用途\nphone|手机号|用于会员登录与账号绑定'}
        />
        <Form.Input field="contactInfo" label="联系方式" placeholder="邮箱 / 电话等（选填）" />
      </EditFormModal>
    </div>
  );
}
