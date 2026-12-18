import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const requiredIds = [
  'app',
  'topbar',
  'brand-title',
  'btn-history',
  'btn-prizes',
  'btn-settings',
  'btn-present',
  'hud-duration',
  'hud-status',
  'stage',
  'wheel-stage',
  'wheel-frame',
  'wheel-canvas',
  'wheel-pointer',
  'prize-strip',
  'btn-spin',
  'btn-spin-label',
  'btn-shuffle',
  'btn-exit-present',
  'confetti-canvas',
  'app-toast',
  'dialog-prizes',
  'dialog-settings',
  'dialog-history',
  'dialog-result',
  'dialog-confirm',
  'confirm-title',
  'confirm-message',
  'btn-confirm-ok',
  'btn-confirm-cancel',
  'sr-announcer',
];

describe('index.html landmarks', () => {
  test('contains every DOM-contract id exactly once', () => {
    for (const id of requiredIds) {
      const matches = html.match(new RegExp(`(?<![-\\w])id="${id}"`, 'g')) ?? [];
      expect(matches, `#${id}`).toHaveLength(1);
    }
  });

  test('contains no inline handlers, remote resources, or emoji-dependent assets', () => {
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toMatch(/<style[\s>]/i);
    expect(html).toContain('type="module"');
    expect(html).toContain('name="viewport"');
  });

  test('panels and result dialog stay empty shells for their owning tickets', () => {
    expect(html).toMatch(/<dialog id="dialog-prizes"[^>]*><\/dialog>/);
    expect(html).toMatch(/<dialog id="dialog-settings"[^>]*><\/dialog>/);
    expect(html).toMatch(/<dialog id="dialog-history"[^>]*><\/dialog>/);
    expect(html).toMatch(/<dialog id="dialog-result"[^>]*><\/dialog>/);
  });

  test('result-screen testid exists only on the outer result dialog', () => {
    expect(html.match(/data-testid="result-screen"/g) ?? []).toHaveLength(1);
  });
});
