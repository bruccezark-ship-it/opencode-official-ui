import { describe, expect, it } from 'bun:test';
import { isPlaywrightModuleNotFoundError, PLAYWRIGHT_CORE_VERSION } from './ensure-playwright.js';

describe('ensure-playwright', () => {
  it('exports a pinned playwright-core version', () => {
    expect(PLAYWRIGHT_CORE_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('detects ERR_MODULE_NOT_FOUND for playwright-core', () => {
    const error = Object.assign(new Error("Cannot find package 'playwright-core'"), {
      code: 'ERR_MODULE_NOT_FOUND',
    });
    expect(isPlaywrightModuleNotFoundError(error)).toBe(true);
  });

  it('detects message-only module not found errors', () => {
    expect(
      isPlaywrightModuleNotFoundError(
        new Error("Cannot find package 'playwright-core' imported from /home/ubuntu/.opencode-deploy/cli/cli.mjs"),
      ),
    ).toBe(true);
  });

  it('ignores unrelated errors', () => {
    expect(isPlaywrightModuleNotFoundError(new Error('browser launch failed'))).toBe(false);
  });
});
