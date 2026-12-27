// 组装独立的 Host Agent 发布目录（与 server 发布包同布局约定：dist + package.json，安装依赖后 node dist/index.js）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const AGENT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = path.resolve(AGENT_ROOT, '../..');

const { values } = parseArgs({
  options: {
    out: { type: 'string', default: path.join(REPO_ROOT, 'release_artifacts', 'host-agent') },
  },
});

const outDir = path.resolve(process.env.INIT_CWD || process.cwd(), values.out);
const distDir = path.join(AGENT_ROOT, 'dist');
if (!fs.existsSync(path.join(distDir, 'index.js'))) {
  console.error('[package-host-agent] 缺少 dist/index.js，请先执行 pnpm --filter @zenith/host-agent run build');
  process.exit(1);
}

const sourcePkg = JSON.parse(fs.readFileSync(path.join(AGENT_ROOT, 'package.json'), 'utf8'));
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
fs.cpSync(distDir, path.join(outDir, 'dist'), { recursive: true });

const packaged = {
  name: sourcePkg.name,
  version: sourcePkg.version,
  private: true,
  type: 'module',
  engines: sourcePkg.engines,
  packageManager: sourcePkg.packageManager,
  scripts: { start: 'node dist/index.js' },
  dependencies: {
    'node-pty': sourcePkg.dependencies?.['node-pty'],
    dockerode: sourcePkg.dependencies?.dockerode,
  },
};
fs.writeFileSync(path.join(outDir, 'package.json'), `${JSON.stringify(packaged, null, 2)}\n`);
console.log(`[package-host-agent] 输出目录 ${outDir}`);
