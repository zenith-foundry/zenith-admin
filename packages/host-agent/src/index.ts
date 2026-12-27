import { createHostAgentServer, describeAddress } from './server';
import { loadHostAgentConfig } from './config';

const config = loadHostAgentConfig();
const handle = createHostAgentServer(config);

async function shutdown(signal: string): Promise<void> {
  console.log(`[host-agent] received ${signal}, shutting down`);
  try {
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
  console.log(`[host-agent] listening on ${describeAddress(handle, config)} (pid=${process.pid}, platform=${process.platform})`);
} catch (error) {
  console.error('[host-agent] failed to start:', error);
  process.exit(1);
}
