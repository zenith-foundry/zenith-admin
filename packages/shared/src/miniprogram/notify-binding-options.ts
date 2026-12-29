import {
  eventAvailableChannels,
  getNotificationEvent,
  getNotificationTemplatePlaceholders,
  NOTIFICATION_EVENT_KEYS,
  supportsNotificationPreference,
} from '../messaging';

export const miniprogramNotifyEvents = NOTIFICATION_EVENT_KEYS.filter((key) => {
  const event = getNotificationEvent(key);
  return supportsNotificationPreference(event, 'member') && eventAvailableChannels(event).includes('miniprogram');
}).map((key) => {
  const event = getNotificationEvent(key);
  return {
    key,
    label: event.label,
    variables: [
      ...new Set([
        'now',
        ...getNotificationTemplatePlaceholders(event.title, event.content),
        ...(key === 'member.lifecycle.expiring' ? ['couponIds'] : []),
      ]),
    ],
  };
});

export const miniprogramNotifyEventOptions = miniprogramNotifyEvents.map(({ key, label }) => ({
  value: key,
  label: `${label}（${key}）`,
}));
