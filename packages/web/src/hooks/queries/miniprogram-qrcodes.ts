import { useMemo } from 'react';
import { miniprogramQrcodeContract, type CreateMiniprogramQrcodeInput } from '@zenith/shared/miniprogram';
import { useApiMutation, useApiQuery, createResourceQueries } from '@/lib/contract-query';

export const {
  keys: miniprogramQrcodeKeys,
  useList: useMiniprogramQrcodeList,
  useDetail: useMiniprogramQrcodeDetail,
  useDelete: useDeleteMiniprogramQrcodes,
} = createResourceQueries(miniprogramQrcodeContract);

/** 生成小程序码：durable 命令，成功后刷新列表 */
export function useCreateMiniprogramQrcode() {
  return useApiMutation(miniprogramQrcodeContract.create, {
    invalidate: (qc) => {
      void qc.invalidateQueries({ queryKey: miniprogramQrcodeKeys.lists });
    },
  });
}

/** useEditModal 约定形态（{ id?, values }）的创建 mutation */
export function useSaveMiniprogramQrcode() {
  const mutation = useCreateMiniprogramQrcode();
  const { mutateAsync, isPending } = mutation;
  return useMemo(
    () => ({
      isPending,
      mutateAsync: ({ values }: { id?: number; values: Partial<CreateMiniprogramQrcodeInput> }) =>
        mutateAsync({ body: values as CreateMiniprogramQrcodeInput }),
    }),
    [mutateAsync, isPending],
  );
}

/** 小程序码图片（base64）：按需在预览弹窗打开时才请求 */
export function useMiniprogramQrcodeImage(id: number | null | undefined, enabled = true) {
  return useApiQuery(miniprogramQrcodeContract.image, { params: { id: id ?? 0 } }, { enabled: !!id && enabled });
}
