import { describe, expect, it } from 'vitest';
import { createDirectorySyncSourceSchema } from './validation';

describe('createDirectorySyncSourceSchema', () => {
  it('requires a callback token for Feishu sources', () => {
    const withoutToken = createDirectorySyncSourceSchema.safeParse({
      name: '飞书通讯录',
      type: 'feishu',
      oauthProvider: 'feishu',
    });
    expect(withoutToken.success).toBe(false);
    if (!withoutToken.success) {
      expect(withoutToken.error.issues.some((issue) => issue.path[0] === 'callbackToken')).toBe(true);
    }

    const withToken = createDirectorySyncSourceSchema.safeParse({
      name: '飞书通讯录',
      type: 'feishu',
      oauthProvider: 'feishu',
      callbackToken: 'verification-token',
    });
    expect(withToken.success).toBe(true);
  });
});
