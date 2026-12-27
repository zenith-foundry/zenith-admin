import { OpenAPIHono } from '@hono/zod-openapi';
import { stream } from 'hono/streaming';
import { HTTPException } from 'hono/http-exception';
import { networkDiagContract } from '@zenith/shared/ops';
import { assertRemoteHostAccess } from '../../lib/host-access';
import { defineContractRoute } from '../../lib/contract-route';
import { errBody, okBody, validationHook } from '../../lib/openapi-schemas';
import {
  spawnNetDiag,
  runNslookup,
  checkPort,
  validateHost,
  resolveDns,
  reverseDns,
  httpProbe,
  getInterfaces,
} from '../../services/ops/network-diag.service';

const router = new OpenAPIHono({ defaultHook: validationHook });

// ping / traceroute 逐行流式输出
const streamRoute = defineContractRoute(networkDiagContract.stream, {
  handler: async (c) => {
    const { type, host, hostId } = c.req.valid('query');
    await assertRemoteHostAccess(c, hostId);
    try {
      validateHost(host);
    } catch {
      return c.json(errBody('非法主机名或 IP'), 400);
    }

    const { kill, lines } = await spawnNetDiag(type, host, hostId);

    return stream(c, async (s) => {
      s.onAbort(() => kill());
      try {
        for await (const chunk of lines) {
          await s.write((chunk as Buffer).toString());
        }
      } catch {
        /* client disconnected */
      } finally {
        kill();
      }
    });
  },
});

const nslookupRoute = defineContractRoute(networkDiagContract.nslookup, {
  handler: async (c) => {
    const { host, hostId } = c.req.valid('query');
    await assertRemoteHostAccess(c, hostId);
    const output = await runNslookup(host, hostId);
    return c.json(okBody({ output }), 200);
  },
});

const portCheckRoute = defineContractRoute(networkDiagContract.portCheck, {
  handler: async (c) => {
    const { host, port, hostId } = c.req.valid('json');
    await assertRemoteHostAccess(c, hostId);
    try {
      validateHost(host);
    } catch {
      throw new HTTPException(400, { message: '非法主机名或 IP' });
    }
    const result = await checkPort(host, port, 5000, hostId);
    return c.json(okBody(result), 200);
  },
});

const dnsRoute = defineContractRoute(networkDiagContract.dns, {
  handler: async (c) => {
    const { host, type, hostId } = c.req.valid('query');
    await assertRemoteHostAccess(c, hostId);
    try {
      validateHost(host);
    } catch {
      throw new HTTPException(400, { message: '非法主机名' });
    }
    const result = await resolveDns(host, type, hostId);
    return c.json(okBody(result), 200);
  },
});

const reverseRoute = defineContractRoute(networkDiagContract.reverse, {
  handler: async (c) => {
    const { ip, hostId } = c.req.valid('query');
    await assertRemoteHostAccess(c, hostId);
    try {
      const r = await reverseDns(ip, hostId);
      return c.json(okBody(r), 200);
    } catch (e) {
      throw new HTTPException(400, { message: (e as Error).message });
    }
  },
});

const httpProbeRoute = defineContractRoute(networkDiagContract.httpProbe, {
  handler: async (c) => {
    const { url, hostId } = c.req.valid('json');
    await assertRemoteHostAccess(c, hostId);
    const result = await httpProbe(url, hostId);
    return c.json(okBody(result), 200);
  },
});

const interfacesRoute = defineContractRoute(networkDiagContract.interfaces, {
  handler: async (c) => {
    const { hostId } = c.req.valid('query');
    await assertRemoteHostAccess(c, hostId);
    return c.json(okBody(await getInterfaces(hostId)), 200);
  },
});

router.openapiRoutes([
  streamRoute,
  nslookupRoute,
  portCheckRoute,
  dnsRoute,
  reverseRoute,
  httpProbeRoute,
  interfacesRoute,
] as const);

export default router;
