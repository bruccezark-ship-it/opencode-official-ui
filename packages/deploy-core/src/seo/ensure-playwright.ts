import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execa } from 'execa';
import {
  installChromiumHeadlessShellDirect,
  resolveInstalledHeadlessShellPath,
} from './chromium-install.js';

/** Keep aligned with packages/deploy-core & deploy-server playwright-core dependency. */
export const PLAYWRIGHT_CORE_VERSION = '1.59.1';

export type PlaywrightCoreModule = typeof import('playwright-core');

export function resolveOpencodeDeployHome(): string {
  return join(homedir(), '.opencode-deploy');
}

export function resolveOpencodeDeployBrowsersPath(): string {
  const override = process.env.PLAYWRIGHT_BROWSERS_PATH?.trim();
  if (override) return override;
  return join(resolveOpencodeDeployHome(), 'browsers');
}

const SYSTEM_CHROMIUM_CANDIDATES = [
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
  '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
];

/** Reuse an already-installed system Chrome/Chromium — no large download. */
export function findSystemChromiumExecutable(): string | undefined {
  const envPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();
  if (envPath && existsSync(envPath)) return envPath;

  for (const candidate of SYSTEM_CHROMIUM_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

export function isPlaywrightModuleNotFoundError(error: unknown): boolean {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';
  const message = error instanceof Error ? error.message : String(error);
  return (
    code === 'ERR_MODULE_NOT_FOUND' ||
    code === 'MODULE_NOT_FOUND' ||
    /Cannot find (?:package|module) ['"]playwright-core['"]/i.test(message)
  );
}

async function tryImportPlaywrightCore(): Promise<PlaywrightCoreModule | undefined> {
  try {
    return await import('playwright-core');
  } catch (error) {
    if (!isPlaywrightModuleNotFoundError(error)) throw error;
    return undefined;
  }
}

async function importPlaywrightCoreFromRoot(root: string): Promise<PlaywrightCoreModule> {
  const require = createRequire(join(root, 'package.json'));
  const resolved = require.resolve('playwright-core');
  return (await import(pathToFileURL(resolved).href)) as PlaywrightCoreModule;
}

async function ensureChromiumBrowser(
  pw: PlaywrightCoreModule,
  onStatus?: (message: string) => void,
): Promise<void> {
  const systemChrome = findSystemChromiumExecutable();
  if (systemChrome) {
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH = systemChrome;
    onStatus?.(`使用系统浏览器: ${systemChrome}`);
    return;
  }

  const browsersPath = resolveOpencodeDeployBrowsersPath();
  process.env.PLAYWRIGHT_BROWSERS_PATH = browsersPath;
  mkdirSync(browsersPath, { recursive: true });

  let executablePath: string | undefined;
  try {
    executablePath = pw.chromium.executablePath();
  } catch {
    executablePath = undefined;
  }

  if (executablePath && existsSync(executablePath)) {
    return;
  }

  const existingShell = resolveInstalledHeadlessShellPath();
  if (existingShell) {
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH = existingShell;
    onStatus?.(`使用已安装的 Chromium Headless Shell: ${existingShell}`);
    return;
  }

  // Direct download from chrome-for-testing mirrors (npmmirror path that actually returns 200).
  // Do NOT use PLAYWRIGHT_DOWNLOAD_HOST=.../playwright — builds/cft/* 404s on that mirror.
  await installChromiumHeadlessShellDirect(onStatus);
}

/**
 * Ensure playwright-core can be imported, and Chromium exists under PLAYWRIGHT_BROWSERS_PATH.
 * Remote single-file CLI (~/.opencode-deploy/cli/cli.mjs) externalizes playwright-core;
 * install it under ~/.opencode-deploy when missing so Node can resolve it by walking up.
 */
export async function ensurePlaywrightCore(
  onStatus?: (message: string) => void,
): Promise<PlaywrightCoreModule> {
  let pw = await tryImportPlaywrightCore();

  if (!pw) {
    const root = resolveOpencodeDeployHome();
    const nodeModulesEntry = join(root, 'node_modules', 'playwright-core');
    if (existsSync(nodeModulesEntry)) {
      onStatus?.('正在加载 ~/.opencode-deploy 中的 playwright-core…');
      pw = await importPlaywrightCoreFromRoot(root);
    } else {
      onStatus?.(
        `未找到 playwright-core，正在安装到 ~/.opencode-deploy（playwright-core@${PLAYWRIGHT_CORE_VERSION}）…`,
      );
      mkdirSync(root, { recursive: true });

      const packageJsonPath = join(root, 'package.json');
      if (!existsSync(packageJsonPath)) {
        writeFileSync(
          packageJsonPath,
          `${JSON.stringify({ name: 'opencode-deploy-runtime', private: true }, null, 2)}\n`,
          'utf8',
        );
      }

      try {
        await execa(
          'npm',
          [
            'install',
            `playwright-core@${PLAYWRIGHT_CORE_VERSION}`,
            '--no-fund',
            '--no-audit',
            '--loglevel=error',
          ],
          {
            cwd: root,
            stdio: 'inherit',
            timeout: 600_000,
          },
        );
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(
          [
            '无法自动安装 playwright-core（浏览器爬取路由需要此依赖）。',
            '请确认 serve 机可访问 npm registry，或检查网络后重试。',
            '',
            detail,
          ].join('\n'),
        );
      }

      if (!existsSync(nodeModulesEntry)) {
        throw new Error(
          `playwright-core 安装后仍不可用（期望目录: ${nodeModulesEntry}）。请确认 serve 机已安装 npm。`,
        );
      }

      onStatus?.('playwright-core 安装完成');
      pw = await importPlaywrightCoreFromRoot(root);
    }
  }

  await ensureChromiumBrowser(pw, onStatus);
  return pw;
}
