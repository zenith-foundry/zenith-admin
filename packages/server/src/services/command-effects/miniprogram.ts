import { inputBody, inputParams, registerPayloadEffect } from './payload';
import { testMiniprogramAccountConnection } from '../miniprogram/miniprogram-account.service';
import { createMiniprogramQrcode } from '../miniprogram/miniprogram-qrcode.service';
import { mediaCheckMiniprogramContent, textCheckMiniprogramContent } from '../miniprogram/miniprogram-content.service';
import { replyMiniprogramKfSession } from '../miniprogram/miniprogram-kf.service';
import {
  sendMiniprogramSubscribe,
  syncMiniprogramSubscribeTemplates,
} from '../miniprogram/miniprogram-subscribe.service';

export function registerMiniprogramCommandEffects(): void {
  registerPayloadEffect('miniprogram.accounts.test', async ({ input }) => {
    const { id } = inputParams(input) as { id: number };
    return testMiniprogramAccountConnection(id);
  });
  registerPayloadEffect('miniprogram.qrcodes.create', async ({ input }) => {
    return createMiniprogramQrcode(inputBody(input) as Parameters<typeof createMiniprogramQrcode>[0]);
  });
  registerPayloadEffect('miniprogram.subscribe-templates.sync', async ({ input }) => {
    const { accountId } = inputBody(input) as { accountId: number };
    return syncMiniprogramSubscribeTemplates(accountId);
  });
  registerPayloadEffect('miniprogram.subscribe-sends.send', async ({ input }) => {
    return sendMiniprogramSubscribe(inputBody(input) as Parameters<typeof sendMiniprogramSubscribe>[0]);
  });
  registerPayloadEffect('miniprogram.content-checks.text', async ({ input }) => {
    return textCheckMiniprogramContent(inputBody(input) as Parameters<typeof textCheckMiniprogramContent>[0]);
  });
  registerPayloadEffect('miniprogram.content-checks.media', async ({ input }) => {
    return mediaCheckMiniprogramContent(inputBody(input) as Parameters<typeof mediaCheckMiniprogramContent>[0]);
  });
  registerPayloadEffect('miniprogram.kf.reply', async ({ input }) => {
    const { id } = inputParams(input) as { id: number };
    return replyMiniprogramKfSession(id, inputBody(input) as Parameters<typeof replyMiniprogramKfSession>[1]);
  });
}
