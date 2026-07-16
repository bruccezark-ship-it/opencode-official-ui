import { describe, expect, it } from 'bun:test';
import { CHROMIUM_BROWSER_VERSION, CHROMIUM_REVISION } from './chromium-install.js';

describe('chromium-install', () => {
  it('pins chromium revision matching playwright-core 1.59.1', () => {
    expect(CHROMIUM_REVISION).toBe('1217');
    expect(CHROMIUM_BROWSER_VERSION).toBe('147.0.7727.15');
  });
});
