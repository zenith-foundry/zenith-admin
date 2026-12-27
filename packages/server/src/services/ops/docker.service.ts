import { HTTPException } from 'hono/http-exception';
import { hostAgentDockerCall, isHostAgentEnabled } from '../../lib/host-agent-client';

export interface ContainerInfo {
  id: string;
  shortId: string;
  names: string[];
  image: string;
  imageId: string;
  command: string;
  created: number;
  state: string;
  status: string;
  ports: Array<{ privatePort: number; publicPort: number | undefined; type: string }>;
  composeProject: string | null;
  composeService: string | null;
}

export interface ImageInfo {
  id: string;
  shortId: string;
  repoTags: string[];
  size: number;
  created: number;
  containers: number;
}

export interface PruneResult {
  containersDeleted: number;
  imagesDeleted: number;
  networksDeleted: number;
  volumesDeleted: number;
  spaceReclaimed: number;
}

export interface NetworkInfo {
  id: string;
  name: string;
  driver: string;
  scope: string;
  ipam: { driver: string; subnet?: string; gateway?: string };
  internal: boolean;
  created: string;
  containers: number;
}

export interface VolumeInfo {
  name: string;
  driver: string;
  mountpoint: string;
  scope: string;
  created: string;
  labels: Record<string, string>;
}

export interface ContainerFileEntry {
  name: string;
  path: string;
  type: 'file' | 'dir' | 'symlink';
  size: number;
}

async function dockerCall<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  if (!isHostAgentEnabled()) {
    throw new HTTPException(503, { message: 'Docker 管理需要启用 Host Agent（OPS_RUNTIME=agent）' });
  }
  return hostAgentDockerCall<T>(action, payload);
}

export async function listContainers(): Promise<ContainerInfo[]> {
  return dockerCall<ContainerInfo[]>('containers.list');
}

export async function inspectContainer(id: string) {
  return dockerCall<Record<string, unknown>>('containers.inspect', { id });
}

export async function startContainer(id: string): Promise<void> {
  await dockerCall('containers.start', { id });
}

export async function stopContainer(id: string): Promise<void> {
  await dockerCall('containers.stop', { id });
}

export async function restartContainer(id: string): Promise<void> {
  await dockerCall('containers.restart', { id });
}

export async function getContainerLogs(id: string, tail = 200): Promise<string> {
  const result = await dockerCall<{ logs: string }>('containers.logs', { id, tail });
  return result.logs;
}

export async function getContainerStats(
  id: string,
): Promise<{ cpuPercent: number; memUsage: number; memLimit: number }> {
  return dockerCall<{ cpuPercent: number; memUsage: number; memLimit: number }>('containers.stats', { id });
}

export async function listImages(): Promise<ImageInfo[]> {
  return dockerCall<ImageInfo[]>('images.list');
}

export async function removeImage(id: string): Promise<void> {
  await dockerCall('images.remove', { id });
}

export async function pullImage(repoTag: string): Promise<void> {
  await dockerCall('images.pull', { repoTag });
}

export async function pruneContainers(): Promise<{ containersDeleted: number; spaceReclaimed: number }> {
  return dockerCall('containers.prune');
}

export async function pruneImages(all = false): Promise<{ imagesDeleted: number; spaceReclaimed: number }> {
  return dockerCall('images.prune', { all });
}

export async function pruneNetworks(): Promise<{ networksDeleted: number }> {
  return dockerCall('networks.prune');
}

export async function pruneVolumes(): Promise<{ volumesDeleted: number; spaceReclaimed: number }> {
  return dockerCall('volumes.prune');
}

export async function pruneSystem(): Promise<PruneResult> {
  return dockerCall<PruneResult>('system.prune');
}

export async function listNetworks(): Promise<NetworkInfo[]> {
  return dockerCall<NetworkInfo[]>('networks.list');
}

export async function removeNetwork(id: string): Promise<void> {
  await dockerCall('networks.remove', { id });
}

export async function createNetwork(name: string, driver: string, internal: boolean): Promise<void> {
  await dockerCall('networks.create', { name, driver, internal });
}

export async function listVolumes(): Promise<VolumeInfo[]> {
  return dockerCall<VolumeInfo[]>('volumes.list');
}

export async function removeVolume(name: string): Promise<void> {
  await dockerCall('volumes.remove', { id: name });
}

export async function createVolume(name: string, driver: string): Promise<void> {
  await dockerCall('volumes.create', { name, driver });
}

export async function listContainerFiles(containerId: string, path = '/'): Promise<ContainerFileEntry[]> {
  return dockerCall<ContainerFileEntry[]>('containers.files', { id: containerId, path });
}

export async function readContainerFile(containerId: string, filePath: string): Promise<string> {
  const result = await dockerCall<{ content: string }>('containers.fileContent', { id: containerId, path: filePath });
  return result.content;
}

export async function execInContainer(containerId: string, cmd: string[]): Promise<string> {
  const result = await dockerCall<{ output: string }>('containers.exec', { id: containerId, cmd });
  return result.output;
}
