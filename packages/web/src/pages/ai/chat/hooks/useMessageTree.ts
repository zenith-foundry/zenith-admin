import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { AiChatMessage, AiChatMessageDetails, AiConversation, BranchInfo } from '@zenith/shared/ai';
import { aiConversationContract } from '@zenith/shared/ai';
import { useQueryClient } from '@tanstack/react-query';
import { switchConversationBranch } from '@/hooks/queries/ai-extras';
import { aiConversationKeys } from '@/hooks/queries/ai-conversations';
import { api } from '@/lib/contract-query';
import { convertApiMessage, type ChatMessage as Message } from '../message-adapters';
import type { AIChatDialogueInstance } from '../chat-utils';

interface UseMessageTreeOptions {
  activeConvId: number | null;
  apiMessages: AiChatMessage[] | undefined;
  generating: boolean;
  dialogueRef: RefObject<AIChatDialogueInstance | null>;
  setMessages: Dispatch<SetStateAction<Message[]>>;
  setConversations: Dispatch<SetStateAction<AiConversation[]>>;
}

/**
 * 消息窗口由服务端按分支组织。生成期间由流式气泡持有页面状态。
 */
export function useMessageTree({
  activeConvId,
  apiMessages,
  generating,
  dialogueRef,
  setMessages,
  setConversations,
}: UseMessageTreeOptions) {
  const queryClient = useQueryClient();
  const syncedConvRef = useRef<number | null>(null);
  const [allApiMessages, setAllApiMessages] = useState<AiChatMessage[]>([]);
  const [details, setDetails] = useState<ReadonlyMap<number, AiChatMessageDetails>>(new Map());

  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      setAllApiMessages([]);
      syncedConvRef.current = null;
      return;
    }
    if (!apiMessages) return;
    // 生成中跳过同步:流式气泡即时态为准,saved 事件触发的 refetch 会在
    // generating 归位后经本效应重放——否则中途重置叶子/滚动会造成聊天区闪动
    if (generating) return;
    setAllApiMessages(apiMessages);
    if (syncedConvRef.current !== activeConvId) {
      syncedConvRef.current = activeConvId;
      const scrollTimer = setTimeout(() => dialogueRef.current?.scrollToBottom(false), 120);
      return () => clearTimeout(scrollTimer);
    }
  }, [activeConvId, apiMessages, generating, dialogueRef, setMessages]);

  /** 分支信息（同父同角色兄弟 > 1 时展示切换器） */
  const branchInfo = useMemo(() => {
    const result = new Map<number, BranchInfo>();
    for (const { id, siblings } of allApiMessages) {
      if (siblings.length > 1) result.set(id, { siblings, index: siblings.indexOf(id) });
    }
    return result;
  }, [allApiMessages]);
  const detailIds = useMemo(
    () => new Set(allApiMessages.filter((message) => message.hasDetails).map((message) => message.id)),
    [allApiMessages],
  );

  useEffect(() => {
    if (generating) return;
    setMessages(allApiMessages.map((message) => convertApiMessage(message, details.get(message.id))));
  }, [allApiMessages, details, generating, setMessages]);

  const toggleMessageDetails = useCallback(
    async (messageId: number) => {
      if (!activeConvId) return;
      if (details.has(messageId)) {
        setDetails((previous) => {
          const next = new Map(previous);
          next.delete(messageId);
          return next;
        });
        return;
      }
      const detail = await queryClient.fetchQuery({
        queryKey: aiConversationKeys.messageDetails(activeConvId, messageId),
        queryFn: ({ signal }) =>
          api(aiConversationContract.messageDetails, { params: { id: activeConvId, msgId: messageId } }, { signal }),
        staleTime: 5 * 60_000,
      });
      setDetails((previous) => new Map(previous).set(messageId, detail));
    },
    [activeConvId, details, queryClient],
  );

  /** 分支切换：以目标兄弟消息为起点下探最新叶子并激活 */
  const handleSwitchBranch = useCallback(
    async (siblingDbId: number) => {
      if (!activeConvId || generating) return;
      try {
        const res = await switchConversationBranch(activeConvId, siblingDbId);
        await queryClient.resetQueries({ queryKey: aiConversationKeys.messages(activeConvId), exact: true });
        setConversations((prev) =>
          prev.map((c) => (c.id === activeConvId ? { ...c, activeLeafMsgId: res.activeLeafMsgId } : c)),
        );
      } catch {
        /* 请求层已提示 */
      }
    },
    [activeConvId, generating, queryClient, setConversations],
  );

  return {
    allApiMessages,
    setAllApiMessages,
    branchInfo,
    handleSwitchBranch,
    detailIds,
    details,
    toggleMessageDetails,
  };
}
