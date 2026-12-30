import type { Menu } from '../../identity/contracts';
import { SEED_DATE } from '../_base';

/** 应用搭建：22000 段。 */
export const SEED_MENUS_APP_BUILDER: Menu[] = [
  {
    id: 22000,
    parentId: 0,
    title: '应用搭建',
    name: 'AppBuilderCenter',
    icon: 'Blocks',
    type: 'directory',
    sort: 24,
    status: 'enabled',
    visible: true,
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
  {
    id: 22010,
    parentId: 22000,
    title: '应用台账',
    name: 'AppBuilder',
    path: '/app-builder',
    component: 'app-builder/AppBuilderPage',
    icon: 'AppWindow',
    type: 'menu',
    sort: 1,
    status: 'enabled',
    visible: true,
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
  {
    id: 22020,
    parentId: 22000,
    title: '应用运行',
    name: 'AppBuilderRuntime',
    path: '/app-builder/catalog',
    component: 'app-builder/RuntimeCatalogPage',
    icon: 'Play',
    type: 'menu',
    sort: 2,
    status: 'enabled',
    visible: true,
    createdAt: SEED_DATE,
    updatedAt: SEED_DATE,
  },
];
