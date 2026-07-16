import { createWriteStream, existsSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { mkdir, rm, rename } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** Keep in sync with playwright-core browsers.json for the pinned version. */
export const PLAYWRIGHT_CORE_VERSION = '1.59.1';
export const CHROMIUM_REVISION = '1217';
export const CHROMIUM_BROWSER_VERSION = '147.0.7727.15';

function resolveOpencodeDeployHome(): string {
  return join(homedir(), '.opencode-deploy');
}

function resolveBrowsersPath(): string {
  const override = process.env.PLAYWRIGHT_BROWSERS_PATH?.trim();
  if (override) return override;
  return join(resolveOpencodeDeployHome(), 'browsers');
}

type ChromeTarget = {
  /** chrome-for-testing platform folder, e.g. linux64 */
  cftPlatform: string;
  /** Zip top-level folder name */
  folder: string;
  /** Relative path to executable inside browser dir */
  executableParts: string[];
  /** Playwright cache directory name under PLAYWRIGHT_BROWSERS_PATH */
  browserDirName: string;
  /** Artifact file name in the zip URL */
  zipName: string;
};

function resolveHeadlessShellTarget(): ChromeTarget | undefined {
  const arch = process.arch;
  if (process.platform === 'linux' && arch === 'x64') {
    return {
      cftPlatform: 'linux64',
      folder: 'chrome-headless-shell-linux64',
      executableParts: ['chrome-headless-shell-linux64', 'chrome-headless-shell'],
      browserDirName: `chromium_headless_shell-${CHROMIUM_REVISION}`,
      zipName: 'chrome-headless-shell-linux64.zip',
    };
  }
  if (process.platform === 'linux' && arch === 'arm64') {
    // CfT linux arm64 layout differs; skip direct install.
    return undefined;
  }
  if (process.platform === 'darwin' && arch === 'arm64') {
    return {
      cftPlatform: 'mac-arm64',
      folder: 'chrome-headless-shell-mac-arm64',
      executableParts: ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell'],
      browserDirName: `chromium_headless_shell-${CHROMIUM_REVISION}`,
      zipName: 'chrome-headless-shell-mac-arm64.zip',
    };
  }
  if (process.platform === 'darwin' && arch === 'x64') {
    return {
      cftPlatform: 'mac-x64',
      folder: 'chrome-headless-shell-mac-x64',
      executableParts: ['chrome-headless-shell-mac-x64', 'chrome-headless-shell'],
      browserDirName: `chromium_headless_shell-${CHROMIUM_REVISION}`,
      zipName: 'chrome-headless-shell-mac-x64.zip',
    };
  }
  if (process.platform === 'win32') {
    return {
      cftPlatform: 'win64',
      folder: 'chrome-headless-shell-win64',
      executableParts: ['chrome-headless-shell-win64', 'chrome-headless-shell.exe'],
      browserDirName: `chromium_headless_shell-${CHROMIUM_REVISION}`,
      zipName: 'chrome-headless-shell-win64.zip',
    };
  }
  return undefined;
}

function buildDownloadUrls(target: ChromeTarget): string[] {
  const { cftPlatform, zipName } = target;
  const version = CHROMIUM_BROWSER_VERSION;
  return [
    // Working CN mirror (verified 200). Do NOT use playwright/builds/cft — that 404s on npmmirror.
    `https://cdn.npmmirror.com/binaries/chrome-for-testing/${version}/${cftPlatform}/${zipName}`,
    `https://storage.googleapis.com/chrome-for-testing-public/${version}/${cftPlatform}/${zipName}`,
    `https://cdn.playwright.dev/chrome-for-testing-public/${version}/${cftPlatform}/${zipName}`,
  ];
}

function loadYauzl(): {
  open: (
    path: string,
    options: { lazyEntries: boolean },
    callback: (err: Error | null, zipfile?: YauzlZipFile) => void,
  ) => void;
} {
  const require = createRequire(join(resolveOpencodeDeployHome(), 'package.json'));
  try {
    const root = dirname(require.resolve('playwright-core/package.json'));
    return require(join(root, 'lib/zipBundle.js')).yauzl;
  } catch {
    const fallback = createRequire(import.meta.url);
    const root = dirname(fallback.resolve('playwright-core/package.json'));
    return fallback(join(root, 'lib/zipBundle.js')).yauzl;
  }
}

type YauzlZipFile = {
  readEntry: () => void;
  openReadStream: (
    entry: { fileName: string },
    callback: (err: Error | null, stream?: NodeJS.ReadableStream) => void,
  ) => void;
  on: (event: string, cb: (...args: any[]) => void) => void;
};

async function extractZipWithYauzl(zipPath: string, targetDir: string): Promise<void> {
  const yauzl = loadYauzl();
  await mkdir(targetDir, { recursive: true });

  await new Promise<void>((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) {
        reject(err ?? new Error('failed to open zip'));
        return;
      }

      zipfile.readEntry();
      zipfile.on('entry', (entry: { fileName: string }) => {
        const dest = join(targetDir, entry.fileName);
        if (/\/$/.test(entry.fileName)) {
          mkdirSync(dest, { recursive: true });
          zipfile.readEntry();
          return;
        }

        mkdirSync(dirname(dest), { recursive: true });
        zipfile.openReadStream(entry, (streamErr, stream) => {
          if (streamErr || !stream) {
            reject(streamErr ?? new Error('failed to read zip entry'));
            return;
          }
          const out = createWriteStream(dest);
          stream.pipe(out);
          out.on('finish', () => zipfile.readEntry());
          out.on('error', reject);
          stream.on('error', reject);
        });
      });
      zipfile.on('end', () => resolve());
      zipfile.on('error', reject);
    });
  });
}

async function downloadToFile(
  url: string,
  destFile: string,
  onStatus?: (message: string) => void,
): Promise<void> {
  const response = await fetch(url, {
    redirect: 'follow',
    headers: { 'user-agent': `opencode-deploy/${PLAYWRIGHT_CORE_VERSION}` },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}`);
  }

  const total = Number(response.headers.get('content-length') || 0);
  if (total > 0) {
    onStatus?.(`开始下载 ${(total / 1024 / 1024).toFixed(1)} MB…`);
  }

  // ~110MB — load then write; simpler/more reliable than streaming across Node fetch adapters.
  const buffer = Buffer.from(await response.arrayBuffer());
  if (total > 0 && buffer.byteLength !== total) {
    throw new Error(`下载不完整: ${buffer.byteLength} !== ${total}`);
  }
  writeFileSync(destFile, buffer);
  onStatus?.(`下载完成（${(buffer.byteLength / 1024 / 1024).toFixed(1)} MB）`);
}

function writeInstallMarkers(browserDir: string): void {
  writeFileSync(join(browserDir, 'INSTALLATION_COMPLETE'), '');
  writeFileSync(join(browserDir, 'DEPENDENCIES_VALIDATED'), '');
}

/**
 * Download Chrome for Testing headless-shell from working mirrors and install into
 * PLAYWRIGHT_BROWSERS_PATH. Avoids playwright CLI + broken PLAYWRIGHT_DOWNLOAD_HOST paths.
 */
export async function installChromiumHeadlessShellDirect(
  onStatus?: (message: string) => void,
): Promise<string> {
  const target = resolveHeadlessShellTarget();
  if (!target) {
    throw new Error(`当前平台暂不支持自动下载 Chromium（${process.platform}/${process.arch}）`);
  }

  const browsersPath = resolveBrowsersPath();
  process.env.PLAYWRIGHT_BROWSERS_PATH = browsersPath;
  await mkdir(browsersPath, { recursive: true });

  const browserDir = join(browsersPath, target.browserDirName);
  const executablePath = join(browserDir, ...target.executableParts);
  if (existsSync(executablePath)) {
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH = executablePath;
    return executablePath;
  }

  const urls = buildDownloadUrls(target);
  const tempRoot = join(tmpdir(), `opencode-deploy-chromium-${Date.now()}`);
  await mkdir(tempRoot, { recursive: true });
  const zipPath = join(tempRoot, target.zipName);
  const extractDir = join(tempRoot, 'extract');

  let lastError: unknown;
  try {
    for (const url of urls) {
      try {
        onStatus?.(`正在从镜像下载 Chromium Headless Shell（约 110MB）…\n${url}`);
        await downloadToFile(url, zipPath, onStatus);
        onStatus?.('正在解压 Chromium…');
        await mkdir(extractDir, { recursive: true });
        await extractZipWithYauzl(zipPath, extractDir);

        // Zip root is chrome-headless-shell-*/ — move into playwright cache layout.
        await rm(browserDir, { recursive: true, force: true });
        await mkdir(browserDir, { recursive: true });

        const extractedFolder = join(extractDir, target.folder);
        if (!existsSync(extractedFolder)) {
          throw new Error(`解压后未找到目录: ${extractedFolder}`);
        }
        await rename(extractedFolder, join(browserDir, target.folder));
        writeInstallMarkers(browserDir);

        if (process.platform !== 'win32' && existsSync(executablePath)) {
          chmodSync(executablePath, 0o755);
        }

        if (!existsSync(executablePath)) {
          throw new Error(`安装后未找到可执行文件: ${executablePath}`);
        }

        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH = executablePath;
        onStatus?.(`Chromium 已就绪: ${executablePath}`);
        return executablePath;
      } catch (error) {
        lastError = error;
        onStatus?.(
          `镜像下载失败，尝试下一个源…（${error instanceof Error ? error.message : String(error)}）`,
        );
        await rm(zipPath, { force: true }).catch(() => undefined);
        await rm(extractDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  } finally {
    await rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
  }

  const detail = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`自动下载 Chromium 失败（已尝试 ${urls.length} 个镜像）: ${detail}`);
}

export function resolveInstalledHeadlessShellPath(): string | undefined {
  const target = resolveHeadlessShellTarget();
  if (!target) return undefined;
  const browsersPath = resolveBrowsersPath();
  const executablePath = join(browsersPath, target.browserDirName, ...target.executableParts);
  return existsSync(executablePath) ? executablePath : undefined;
}
