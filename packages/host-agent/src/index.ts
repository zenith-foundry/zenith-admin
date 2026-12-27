import { createHostAgentServer, describeAddress } from './server';
import { loadHostAgentConfig } from './config';
import { startHostAgentTunnelClient } from './tunnel-client';

const config = loadHostAgentConfig();
if (config.tunnelUrl && !config.tunnelHostId) {
  console.error('[host-agent] HOST_AGENT_TUNNEL_URL requires HOST_AGENT_TUNNEL_HOST_ID');
  process.exit(1);
}
const runtimeConfig = config.tunnelUrl ? { ...config, host: '127.0.0.1', port: 0, socketPath: undefined } : config;
const handle = createHostAgentServer(runtimeConfig);
let tunnelClient: { stop: () => void } | null = null;

async function shutdown(signal: string): Promise<void> {
  console.log(`[host-agent] received ${signal}, shutting down`);
  try {
    tunnelClient?.stop();
    await handle.close();
  } finally {
    process.exit(0);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

process.on('uncaughtException', (error) => {
  console.error('[host-agent] uncaught exception', error);
});

process.on('unhandledRejection', (error) => {
  console.error('[host-agent] unhandled rejection', error);
});

try {
  await handle.listen();
  if (config.tunnelUrl) {
    tunnelClient = startHostAgentTunnelClient(config, handle);
    console.log(
      `[host-agent] outbound tunnel connected to ${config.tunnelUrl} as host#${config.tunnelHostId} (local pid=${process.pid}, platform=${process.platform})`,
    );
  } else {
    console.log(
      `[host-agent] listening on ${describeAddress(handle, config)} (pid=${process.pid}, platform=${process.platform})`,
    );
  }
} catch (error) {
  console.error('[host-agent] failed to start:', error);
  process.exit(1);
}
