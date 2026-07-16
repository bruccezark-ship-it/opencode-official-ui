import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFile, writeFile, mkdir, chmod } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import {
  globalConfigSchema,
  projectConfigSchema,
  type DeployConfig,
  type GlobalConfig,
  type ProjectConfig,
} from './schema.js';

const GLOBAL_CONFIG_DIR = join(homedir(), '.opencode-deploy');
const GLOBAL_CONFIG_PATH = join(GLOBAL_CONFIG_DIR, 'config.json');

/** JSON-only project config places (avoid cosmiconfig → typescript in the remote CLI bundle). */
const PROJECT_CONFIG_FILES = ['.opencode-deployrc', '.opencode-deployrc.json'] as const;

function applyEnvOverrides(config: Partial<GlobalConfig>): Partial<GlobalConfig> {
  const result = { ...config };

  if (process.env.TENCENT_SECRET_ID || process.env.TENCENT_SECRET_KEY) {
    result.tencent = {
      secretId: process.env.TENCENT_SECRET_ID ?? config.tencent?.secretId ?? '',
      secretKey: process.env.TENCENT_SECRET_KEY ?? config.tencent?.secretKey ?? '',
      region: process.env.TENCENT_CLOUD_REGION ?? config.tencent?.region ?? 'ap-guangzhou',
    };
  }

  const cosBucket = process.env.OPENCODE_DEPLOY_COS_BUCKET;
  if (cosBucket) {
    result.cos = {
      bucket: cosBucket,
      prefix: process.env.OPENCODE_DEPLOY_COS_PREFIX ?? config.cos?.prefix ?? 'sites',
    };
  }

  const baseDomain = process.env.OPENCODE_DEPLOY_BASE_DOMAIN;
  if (baseDomain) {
    result.domain = { baseDomain, protocol: config.domain?.protocol ?? 'http' };
    result.dns = { domain: baseDomain, recordLine: config.dns?.recordLine ?? '默认', ttl: config.dns?.ttl ?? 600 };
  }

  return result;
}

export async function loadGlobalConfig(): Promise<GlobalConfig> {
  if (!existsSync(GLOBAL_CONFIG_PATH)) {
    throw new ConfigError(
      `未找到 COS 发布配置（须存放在 opencode serve 所在机器，而非 Web UI）：${GLOBAL_CONFIG_PATH}\n` +
        `请在该机器上运行: node packages/deploy-server/dist/cli.js config\n` +
        `也可设置环境变量 TENCENT_SECRET_ID / TENCENT_SECRET_KEY（同样仅限 serve 进程）`,
    );
  }

  const raw = JSON.parse(await readFile(GLOBAL_CONFIG_PATH, 'utf-8'));
  const merged = applyEnvOverrides(raw);
  return globalConfigSchema.parse(merged);
}

export async function saveGlobalConfig(config: GlobalConfig): Promise<void> {
  await mkdir(GLOBAL_CONFIG_DIR, { recursive: true });
  await writeFile(GLOBAL_CONFIG_PATH, JSON.stringify(config, null, 2), 'utf-8');
  await chmod(GLOBAL_CONFIG_PATH, 0o600);
}

async function readJsonFile(path: string): Promise<unknown | undefined> {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(await readFile(path, 'utf-8')) as unknown;
  } catch {
    return undefined;
  }
}

export async function loadProjectConfig(projectRoot: string): Promise<ProjectConfig> {
  for (const name of PROJECT_CONFIG_FILES) {
    const raw = await readJsonFile(join(projectRoot, name));
    if (raw && typeof raw === 'object') {
      return projectConfigSchema.parse(raw);
    }
  }

  const pkg = await readJsonFile(join(projectRoot, 'package.json'));
  if (pkg && typeof pkg === 'object' && 'opencode-deploy' in pkg) {
    const nested = (pkg as { 'opencode-deploy'?: unknown })['opencode-deploy'];
    if (nested && typeof nested === 'object') {
      return projectConfigSchema.parse(nested);
    }
  }

  return projectConfigSchema.parse({});
}

export async function saveProjectConfig(
  projectRoot: string,
  config: ProjectConfig,
): Promise<void> {
  const configPath = join(projectRoot, '.opencode-deployrc');
  await writeFile(configPath, JSON.stringify(config, null, 2), 'utf-8');
}

export async function loadDeployConfig(projectRoot: string): Promise<DeployConfig> {
  const [global, project] = await Promise.all([
    loadGlobalConfig(),
    loadProjectConfig(projectRoot),
  ]);

  if (global.dns.domain !== global.domain.baseDomain) {
    global.dns.domain = global.domain.baseDomain;
  }

  return { ...global, project };
}

export function getGlobalConfigPath(): string {
  return GLOBAL_CONFIG_PATH;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function createDefaultGlobalConfig(): GlobalConfig {
  return {
    tencent: {
      secretId: '',
      secretKey: '',
      region: 'ap-guangzhou',
    },
    cos: {
      bucket: '',
      prefix: 'sites',
    },
    cdn: {
      serviceType: 'web',
      area: 'mainland',
      https: false,
      defaultCacheRules: [
        { type: 'file', rule: 'html', ttl: 0 },
        { type: 'file', rule: 'js,css', ttl: 2592000 },
        { type: 'file', rule: 'jpg,png,svg,webp,ico,woff,woff2', ttl: 2592000 },
      ],
    },
    dns: {
      domain: 'example.com',
      recordLine: '默认',
      ttl: 600,
    },
    domain: {
      baseDomain: 'example.com',
      protocol: 'http',
    },
  };
}
