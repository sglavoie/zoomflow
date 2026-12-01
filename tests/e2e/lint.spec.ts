import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { source, previewReady } from './helpers';

const fixture = (name: string) => readFileSync(`fixtures/lint/${name}.d2`, 'utf8');

test('bundled stdlib and live lint diagnostics recover, with optional backlink warnings', async ({ page }) => {
  await page.goto('/'); await previewReady(page);
  const option = async (label: string, checked: boolean) => {
    await page.locator('#source-tab-lint').click();
    await page.getByLabel(label).setChecked(checked);
    await page.locator('#source-tab-source').click();
  };
  const open = async (source: string) => {
    await page.locator('#file').setInputFiles({ name: 'lint.d2', mimeType: 'text/plain', buffer: Buffer.from(source) });
  };
  await open(fixture('mismatched'));
  await expect(page.locator('#lint-summary')).toHaveText('No lint issues');
  await option('Check boundary ports', true);
  await expect(page.locator('#lint-summary')).toContainText('5 lint errors');
  await expect(page.locator('#compile-error')).toBeHidden();
  await expect(page.locator('.zf-stage [data-shape-id="checkout"]')).toBeVisible();
  await expect(page.locator('.cm-lintRange-error').first()).toBeVisible();
  await page.locator('#show-diagnostics').click();
  await expect(page.locator('.cm-panel-lint')).toContainText('Zero boundary pairs evaluated');
  await expect(page.locator('.cm-panel-lint')).toContainText('boundary-out');
  await option('Check boundary ports', false);
  await expect(page.locator('#lint-summary')).toHaveText('No lint issues');
  await option('Check boundary ports', true);
  await open(readFileSync('fixtures/order.d2', 'utf8'));
  await expect(page.locator('#lint-summary')).toHaveText('No lint issues');

  // Exercise the debounce/edit path rather than only file loading.
  await source(page).click();
  await source(page).press('ControlOrMeta+a');
  await page.keyboard.insertText(fixture('labelled'));
  await expect(page.locator('#lint-summary')).toHaveText('No lint issues');
  await expect(page.locator('.cm-lintRange-error')).toHaveCount(0);
  await expect(page.locator('#compile-error')).toBeHidden();

  await open(fixture('labelled').replace('    back.link: _\n', ''));
  await expect(page.locator('#viewer')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('#lint-summary')).toHaveText('No lint issues');
  await option('Check parent backlinks', true);
  await expect(page.locator('#lint-summary')).toHaveText('0 lint errors, 1 warning');
  await expect(page.locator('.cm-panel-lint')).toContainText('missing-backlink');
  await option('Check parent backlinks', false);
  await expect(page.locator('#lint-summary')).toHaveText('No lint issues');

  await open(fixture('navigation'));
  await expect(page.locator('#lint-summary')).toHaveText('2 lint errors, 1 warning');
  await expect(page.locator('.cm-panel-lint')).toContainText('dangling-link');
  await expect(page.locator('.cm-panel-lint')).toContainText('orphan-board');
  await open('broken: {');
  await expect(page.locator('#compile-error')).toBeVisible();
  await expect(page.locator('#lint-summary')).toContainText('source error');
  await expect(page.locator('.cm-panel-lint')).not.toContainText('dangling-link');
  await open(fixture('labelled'));
  await expect(page.locator('#lint-summary')).toHaveText('No lint issues');
  await expect(page.locator('#compile-error')).toBeHidden();
  // A misspelt library class is otherwise silent: D2 applies nothing.
  await open('...@zoomflow\na.class: zf-stat');
  await expect(page.locator('#lint-summary')).toHaveText('0 lint errors, 1 warning');
  await expect(page.locator('.cm-panel-lint')).toContainText('Class "zf-stat" is not defined');
});
