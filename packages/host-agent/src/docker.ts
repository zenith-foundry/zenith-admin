import { PassThrough } from 'node:stream';
import type Dockerode from 'dockerode';
import type { HostAgentConfig } from './config';
import { HostAgentRequestError } from './pty-sessions';

let dockerInstance: Dockerode | null = null;

async function getDocker(config: HostAgentConfig): Promise<Dockerode> {
  if (dockerInstance) return dockerInstance;
  const mod = await import('dockerode');
  const Ctor = (mod.default ?? mod) as unknown as typeof Dockerode;
  dockerInstance = config.dockerSocketPath ? new Ctor({ socketPath: config.dockerSocketPath }) : new Ctor();
  return dockerInstance;
}

function demuxDockerStream(buf: Buffer): string {
  let offset = 0;
  const chunks: string[] = [];
  while (offset + 8 <= buf.length) {
    const size = buf.readUInt32BE(offset + 4);
    const text = buf.subarray(offset + 8, offset + 8 + size).toString('utf8');
    chunks.push(text);
    offset += 8 + size;
  }
  return chunks.join('');
}

async function execInContainer(docker: Dockerode, containerId: string, cmd: string[]): Promise<string> {
  const container = docker.getContainer(containerId);
  const exec = await container.exec({
    Cmd: cmd,
    AttachStdout: true,
    AttachStderr: true,
    Tty: false,
  });
  const stream = await exec.start({ hijack: true, stdin: false });
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const pt = new PassThrough();
    pt.on('data', (d: Buffer) => chunks.push(d));
    (container.modem as unknown as { demuxStream: (...args: unknown[]) => void }).demuxStream(stream, pt, pt);
    stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    stream.on('error', reject);
    pt.on('error', reject);
  });
}

function parseLsLa(
  output: string,
  basePath: string,
): Array<{ name: string; path: string; type: string; size: number }> {
  const entries: Array<{ name: string; path: string; type: string; size: number }> = [];
  for (const line of output.trim().split('\n')) {
    if (!line || line.startsWith('total') || line.includes('cannot access') || line.includes('No such file')) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 9) continue;
    const perms = parts[0]!;
    const size = Number.parseInt(parts[4]!, 10);
    const rawName = parts.slice(8).join(' ').trim();
    if (!rawName || rawName === '.' || rawName === '..') continue;
    const name = rawName.includes(' -> ') ? rawName.split(' -> ')[0]!.trim() : rawName;
    if (!name) continue;
    const type = perms.startsWith('d') ? 'dir' : perms.startsWith('l') ? 'symlink' : 'file';
    const fullPath = basePath === '/' ? `/${name}` : `${basePath.replace(/\/$/, '')}/${name}`;
    entries.push({ name, path: fullPath, type, size: Number.isNaN(size) ? 0 : size });
  }
  return entries;
}

export async function handleDockerAction(
  action: string,
  payload: Record<string, unknown>,
  config: HostAgentConfig,
): Promise<unknown> {
  const docker = await getDocker(config);
  const id = typeof payload.id === 'string' ? payload.id : '';
  try {
    switch (action) {
      case 'containers.list': {
        const containers = await docker.listContainers({ all: true });
        return containers.map((c) => ({
          id: c.Id,
          shortId: c.Id.slice(0, 12),
          names: c.Names.map((n) => n.replace(/^\//, '')),
          image: c.Image,
          imageId: c.ImageID.replace('sha256:', '').slice(0, 12),
          command: c.Command,
          created: c.Created,
          state: c.State,
          status: c.Status,
          ports: (c.Ports ?? []).map((p) => ({
            privatePort: p.PrivatePort,
            publicPort: p.PublicPort,
            type: p.Type,
          })),
          composeProject: c.Labels?.['com.docker.compose.project'] ?? null,
          composeService: c.Labels?.['com.docker.compose.service'] ?? null,
        }));
      }
      case 'containers.inspect':
        return docker.getContainer(id).inspect();
      case 'containers.start':
        await docker.getContainer(id).start();
        return { ok: true };
      case 'containers.stop':
        await docker.getContainer(id).stop({ t: 10 });
        return { ok: true };
      case 'containers.restart':
        await docker.getContainer(id).restart({ t: 10 });
        return { ok: true };
      case 'containers.logs': {
        const tail = typeof payload.tail === 'number' ? payload.tail : 200;
        const stream = await docker.getContainer(id).logs({ stdout: true, stderr: true, tail, timestamps: false });
        return { logs: demuxDockerStream(stream as unknown as Buffer) };
      }
      case 'containers.stats': {
        const stats = (await docker.getContainer(id).stats({ stream: false })) as {
          cpu_stats: { cpu_usage: { total_usage: number }; system_cpu_usage: number; online_cpus?: number };
          precpu_stats: { cpu_usage: { total_usage: number }; system_cpu_usage: number };
          memory_stats: { usage: number; limit: number };
        };
        const cpuDelta = stats.cpu_stats.cpu_usage.total_usage - stats.precpu_stats.cpu_usage.total_usage;
        const systemDelta = stats.cpu_stats.system_cpu_usage - stats.precpu_stats.system_cpu_usage;
        const numCpus = stats.cpu_stats.online_cpus ?? 1;
        const cpuPercent = systemDelta > 0 ? (cpuDelta / systemDelta) * numCpus * 100 : 0;
        return {
          cpuPercent: Math.round(cpuPercent * 100) / 100,
          memUsage: stats.memory_stats.usage,
          memLimit: stats.memory_stats.limit,
        };
      }
      case 'containers.files': {
        const target = typeof payload.path === 'string' && payload.path ? payload.path : '/';
        try {
          const output = await execInContainer(docker, id, ['ls', '-la', '--', target]);
          return parseLsLa(output, target);
        } catch {
          return [];
        }
      }
      case 'containers.fileContent': {
        const target = typeof payload.path === 'string' ? payload.path : '';
        return { content: await execInContainer(docker, id, ['cat', '--', target]) };
      }
      case 'containers.exec': {
        const cmd = Array.isArray(payload.cmd)
          ? payload.cmd.filter((item): item is string => typeof item === 'string')
          : [];
        return { output: await execInContainer(docker, id, cmd) };
      }
      case 'containers.prune': {
        const res = (await docker.pruneContainers({})) as { ContainersDeleted?: string[]; SpaceReclaimed?: number };
        return { containersDeleted: (res.ContainersDeleted ?? []).length, spaceReclaimed: res.SpaceReclaimed ?? 0 };
      }
      case 'images.list': {
        const images = await docker.listImages({ all: false });
        return images.map((img) => ({
          id: img.Id,
          shortId: img.Id.replace('sha256:', '').slice(0, 12),
          repoTags: img.RepoTags?.filter((t) => t !== '<none>:<none>') ?? [],
          size: img.Size,
          created: img.Created,
          containers: img.Containers ?? 0,
        }));
      }
      case 'images.remove':
        await docker.getImage(id).remove({ force: false });
        return { ok: true };
      case 'images.pull': {
        const repoTag = typeof payload.repoTag === 'string' ? payload.repoTag : '';
        await new Promise<void>((resolve, reject) => {
          docker.pull(repoTag, (err: Error | null, stream: NodeJS.ReadableStream) => {
            if (err) {
              reject(err);
              return;
            }
            docker.modem.followProgress(stream, (err2: Error | null) => {
              if (err2) reject(err2);
              else resolve();
            });
          });
        });
        return { ok: true };
      }
      case 'images.prune': {
        const all = Boolean(payload.all);
        const filters = JSON.stringify({ dangling: { [all ? 'false' : 'true']: true } });
        const res = (await docker.pruneImages({ filters })) as { ImagesDeleted?: unknown[]; SpaceReclaimed?: number };
        return { imagesDeleted: (res.ImagesDeleted ?? []).length, spaceReclaimed: res.SpaceReclaimed ?? 0 };
      }
      case 'networks.list': {
        const nets = await docker.listNetworks();
        return nets.map((n) => {
          const ipamConfig = n.IPAM?.Config?.[0] ?? {};
          return {
            id: n.Id,
            name: n.Name,
            driver: n.Driver,
            scope: n.Scope,
            ipam: {
              driver: n.IPAM?.Driver ?? 'default',
              subnet: ipamConfig.Subnet,
              gateway: ipamConfig.Gateway,
            },
            internal: n.Internal,
            created: n.Created,
            containers: Object.keys(n.Containers ?? {}).length,
          };
        });
      }
      case 'networks.remove':
        await docker.getNetwork(id).remove();
        return { ok: true };
      case 'networks.create':
        await docker.createNetwork({
          Name: typeof payload.name === 'string' ? payload.name : '',
          Driver: typeof payload.driver === 'string' ? payload.driver : 'bridge',
          Internal: Boolean(payload.internal),
        });
        return { ok: true };
      case 'networks.prune': {
        const res = (await docker.pruneNetworks({})) as { NetworksDeleted?: string[] };
        return { networksDeleted: (res.NetworksDeleted ?? []).length };
      }
      case 'volumes.list': {
        const result = await docker.listVolumes();
        return (result.Volumes ?? []).map((v) => ({
          name: v.Name,
          driver: v.Driver,
          mountpoint: v.Mountpoint,
          scope: v.Scope,
          created: (v as unknown as { CreatedAt?: string }).CreatedAt ?? '',
          labels: (v.Labels ?? {}) as Record<string, string>,
        }));
      }
      case 'volumes.remove':
        await docker.getVolume(id).remove();
        return { ok: true };
      case 'volumes.create':
        await docker.createVolume({
          Name: typeof payload.name === 'string' ? payload.name : '',
          Driver: typeof payload.driver === 'string' ? payload.driver : 'local',
        });
        return { ok: true };
      case 'volumes.prune': {
        const res = (await docker.pruneVolumes({})) as { VolumesDeleted?: string[]; SpaceReclaimed?: number };
        return { volumesDeleted: (res.VolumesDeleted ?? []).length, spaceReclaimed: res.SpaceReclaimed ?? 0 };
      }
      case 'system.prune': {
        const [c, i, n] = await Promise.all([
          handleDockerAction('containers.prune', {}, config) as Promise<{
            containersDeleted: number;
            spaceReclaimed: number;
          }>,
          handleDockerAction('images.prune', { all: false }, config) as Promise<{
            imagesDeleted: number;
            spaceReclaimed: number;
          }>,
          handleDockerAction('networks.prune', {}, config) as Promise<{ networksDeleted: number }>,
        ]);
        return {
          containersDeleted: c.containersDeleted,
          imagesDeleted: i.imagesDeleted,
          networksDeleted: n.networksDeleted,
          volumesDeleted: 0,
          spaceReclaimed: c.spaceReclaimed + i.spaceReclaimed,
        };
      }
      default:
        throw new HostAgentRequestError(`Unsupported docker action: ${action}`, 400);
    }
  } catch (error) {
    if (error instanceof HostAgentRequestError) throw error;
    const err = error as NodeJS.ErrnoException;
    throw new HostAgentRequestError(
      err?.message ?? String(error),
      502,
      typeof err?.code === 'string' ? err.code : undefined,
    );
  }
}
