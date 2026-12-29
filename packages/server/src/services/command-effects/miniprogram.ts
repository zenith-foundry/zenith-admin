import { inputBody, inputParams, registerPayloadEffect } from './payload';
import { testMiniprogramAccountConnection } from '../miniprogram/miniprogram-account.service';
import { createMiniprogramQrcode } from '../miniprogram/miniprogram-qrcode.service';
import { mediaCheckMiniprogramContent, textCheckMiniprogramContent } from '../miniprogram/miniprogram-content.service';
import { replyMiniprogramKfSession } from '../miniprogram/miniprogram-kf.service';
import { syncMiniprogramStats } from '../miniprogram/miniprogram-stats.service';
import {
  bindMiniprogramTester,
  cancelMiniprogramVersionAudit,
  grayReleaseMiniprogramVersion,
  releaseMiniprogramVersion,
  revertGrayMiniprogramVersion,
  rollbackMiniprogramVersion,
  submitMiniprogramVersionAudit,
  syncMiniprogramOnlineVersion,
  syncMiniprogramVersionAudit,
  unbindMiniprogramTester,
  withMiniprogramVersionOperation,
} from '../miniprogram/miniprogram-version.service';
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
  registerPayloadEffect('miniprogram.subscribe-sends.send', async ({ input, commandId }) => {
    return sendMiniprogramSubscribe(
      inputBody(input) as Parameters<typeof sendMiniprogramSubscribe>[0],
      `command:${commandId}`,
    );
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
  registerPayloadEffect('miniprogram.versions.submit-audit', async ({ input }) => {
    const { id } = inputParams(input) as { id: number };
    return withMiniprogramVersionOperation(id, () => submitMiniprogramVersionAudit(id));
  });
  registerPayloadEffect('miniprogram.versions.cancel-audit', async ({ input }) => {
    const { id } = inputParams(input) as { id: number };
    return withMiniprogramVersionOperation(id, () => cancelMiniprogramVersionAudit(id));
  });
  registerPayloadEffect('miniprogram.versions.sync-audit', async ({ input }) => {
    const { id } = inputParams(input) as { id: number };
    return withMiniprogramVersionOperation(id, () => syncMiniprogramVersionAudit(id));
  });
  registerPayloadEffect('miniprogram.versions.release', async ({ input }) => {
    const { id } = inputParams(input) as { id: number };
    return withMiniprogramVersionOperation(id, () => releaseMiniprogramVersion(id));
  });
  registerPayloadEffect('miniprogram.versions.gray-release', async ({ input }) => {
    const { id } = inputParams(input) as { id: number };
    return withMiniprogramVersionOperation(id, () =>
      grayReleaseMiniprogramVersion(id, inputBody(input) as Parameters<typeof grayReleaseMiniprogramVersion>[1]),
    );
  });
  registerPayloadEffect('miniprogram.versions.revert-gray', async ({ input }) => {
    const { id } = inputParams(input) as { id: number };
    return withMiniprogramVersionOperation(id, () => revertGrayMiniprogramVersion(id));
  });
  registerPayloadEffect('miniprogram.versions.rollback', async ({ input }) => {
    const { id } = inputParams(input) as { id: number };
    return withMiniprogramVersionOperation(id, () =>
      rollbackMiniprogramVersion(id, inputBody(input) as Parameters<typeof rollbackMiniprogramVersion>[1]),
    );
  });
  registerPayloadEffect('miniprogram.versions.sync-online', async ({ input }) => {
    const { accountId } = inputParams(input) as { accountId: number };
    return syncMiniprogramOnlineVersion(accountId);
  });
  registerPayloadEffect('miniprogram.testers.bind', async ({ input }) => {
    return bindMiniprogramTester(inputBody(input) as Parameters<typeof bindMiniprogramTester>[0]);
  });
  registerPayloadEffect('miniprogram.testers.unbind', async ({ input }) => {
    const { id } = inputParams(input) as { id: number };
    return unbindMiniprogramTester(id);
  });
  registerPayloadEffect('miniprogram.stats.sync', async ({ input }) => {
    return syncMiniprogramStats(inputBody(input) as Parameters<typeof syncMiniprogramStats>[0]);
  });
}
