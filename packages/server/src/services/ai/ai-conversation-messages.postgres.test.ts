import { afterAll, describe, expect, it } from 'vitest';
import { closeDb, db } from '../../db';
import { withSystemDbScope } from '../../db/scope';
import { users } from '../../db/schema';
import { runWithCurrentUser } from '../../lib/context';
import { createConversation, saveMessages, saveAssistantMessage } from './ai-conversations.service';
import { getMessageDetails, listMessages } from './ai-conversation-messages.service';

const url = process.env.AI_MESSAGES_TEST_DATABASE_URL;
const integration = url && /^\/zenith_workflow_qa_[0-9]+$/.test(new URL(url).pathname) ? describe : describe.skip;

integration('AI conversation message window on PostgreSQL', () => {
  afterAll(closeDb);

  it('reads one branch over two windows and keeps details and private conversations scoped', async () => {
    await withSystemDbScope('ai-messages-qa', async () => {
      const [owner, outsider] = await db
        .insert(users)
        .values(
          ['owner', 'outsider'].map((name) => ({
            username: `ai-${name}-${process.pid}`,
            nickname: name,
            password: 'unused-test-fixture',
          })),
        )
        .returning({ id: users.id });
      const asUser = <T>(user: typeof owner, fn: () => Promise<T>) =>
        runWithCurrentUser(
          {
            userId: user.id,
            username: String(user.id),
            roles: [],
            tenantId: null,
          },
          fn,
        );
      const id = await asUser(owner, async () => {
        const conversation = await createConversation();
        let parent: number | null = null;
        let userMessageId: number | null = null;
        for (let turn = 0; turn < 21; turn += 1) {
          const saved = await saveMessages(
            conversation.id,
            `Question ${turn}`,
            `Answer ${turn}`,
            1,
            1,
            null,
            {},
            parent,
          );
          parent = saved.assistantMsgId;
          userMessageId = saved.userMsgId;
        }
        const alternate = await saveAssistantMessage(
          conversation.id,
          'Alternate',
          1,
          1,
          null,
          { reasoning: 'Separate detail' },
          userMessageId,
        );
        const first = await listMessages(conversation.id, {});
        expect(first.list).toHaveLength(40);
        expect(first.list.at(-1)).toMatchObject({
          id: alternate.assistantMsgId,
          hasDetails: true,
          siblings: [parent, alternate.assistantMsgId],
        });
        expect(first.list.at(-1)).not.toHaveProperty('reasoning');
        const earlier = await listMessages(conversation.id, { beforeId: first.nextBeforeId ?? undefined });
        expect(earlier.list.map(({ content }) => content)).toEqual(['Question 0', 'Answer 0']);
        expect(earlier.nextBeforeId).toBeNull();
        expect(await getMessageDetails(conversation.id, alternate.assistantMsgId!)).toMatchObject({
          reasoning: 'Separate detail',
        });
        return conversation.id;
      });
      await expect(asUser(outsider, () => listMessages(id, {}))).rejects.toMatchObject({ status: 403 });
    });
  });
});
