import { inputBody, inputParams, registerPayloadEffect } from './payload';
import { testMiniprogramAccountConnection } from '../miniprogram/miniprogram-account.service';
import { createMiniprogramQrcode } from '../miniprogram/miniprogram-qrcode.service';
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
}
