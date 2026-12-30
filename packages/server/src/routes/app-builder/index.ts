import { appBuilderContract } from '@zenith/shared/app-builder';
import { defineRouteDomain } from '../_kit';
import appsRoutes from './apps';
import runtimeRoutes from './runtime';
import appBuilderOperations from './operations';

export default defineRouteDomain({
  name: 'app-builder',
  licensing: { feature: 'app-builder' },
  mounts: () => [
    [appBuilderContract.basePath, appsRoutes],
    [appBuilderContract.basePath, runtimeRoutes],
    [appBuilderContract.basePath, appBuilderOperations],
  ],
});
