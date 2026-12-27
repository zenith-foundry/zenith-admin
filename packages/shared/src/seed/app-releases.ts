/**
 * 应用版本管理种子数据。
 *
 * SEED_CLIENT_APPS 进 DB seed：桌面端 / 移动端是产品自带的客户端形态，预置应用记录，
 * 用户也可在「应用管理」中自由增删；版本与制品由管理员真实发布产生。
 */
import type { ClientApp } from '../ops/contracts';
import { SEED_DATE } from './_base';

export const SEED_CLIENT_APPS: ClientApp[] = [
  {
    id: 1,
    appKey: 'zenith-desktop',
    name: 'Zenith 桌面端',
    description: 'Electron 桌面客户端（Windows / macOS / Linux）',
    kind: 'client',
    status: 'enabled',
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
  {
    id: 2,
    appKey: 'zenith-mobile',
    name: 'Zenith 移动端',
    description: '移动客户端（Android / iOS）',
    kind: 'client',
    status: 'enabled',
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
];

