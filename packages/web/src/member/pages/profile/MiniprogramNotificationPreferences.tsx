import { Button, Switch } from '@douyinfe/semi-ui';
import { miniprogramMemberNotificationContract as preferences } from '@zenith/shared/miniprogram';
import { contractKey, useApiMutation, useApiQuery } from '@/lib/contract-query';
import { ApiError } from '@/lib/query';
import { memberRequest } from '../../utils/member-request';

export function MiniprogramNotificationPreferences() {
  const query = useApiQuery(preferences.matrix, {
    requestOptions: { client: memberRequest, silent: true },
    retry: false,
  });
  const mutation = useApiMutation(preferences.save, {
    requestOptions: { client: memberRequest },
    invalidate: (qc) => void qc.invalidateQueries({ queryKey: contractKey(preferences.matrix) }),
  });
  if (query.error instanceof ApiError && query.error.code === 403) return null;

  return (
    <section
      aria-label="小程序订阅消息"
      style={{
        border: '1px solid var(--m-border)',
        background: 'var(--semi-color-bg-0)',
        borderRadius: 12,
        padding: '16px 24px',
        marginBottom: 16,
      }}
    >
      <h2 style={{ fontSize: 15, fontWeight: 600, margin: '0 0 8px' }}>小程序订阅消息</h2>
      {query.isPending && <p role="status">正在加载通知偏好…</p>}
      {query.isError && <Button onClick={() => void query.refetch()}>重新加载通知偏好</Button>}
      {query.isSuccess && (
        <>
          <p>开启后，仍需在微信小程序内同意相应的订阅消息。</p>
          {query.data
            .flatMap(({ events }) => events)
            .flatMap((event) =>
              event.channels.map((channel) => (
                <label
                  key={event.key}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                    marginBlock: 12,
                  }}
                >
                  <span>
                    {event.label}
                    {channel.locked && '（由管理员管理）'}
                  </span>
                  <Switch
                    aria-label={event.label}
                    checked={channel.enabled}
                    disabled={channel.locked || mutation.isPending || query.isFetching}
                    onChange={(enabled) =>
                      mutation.mutate({ body: { items: [{ eventKey: event.key, channel: 'miniprogram', enabled }] } })
                    }
                  />
                </label>
              )),
            )}
        </>
      )}
    </section>
  );
}
