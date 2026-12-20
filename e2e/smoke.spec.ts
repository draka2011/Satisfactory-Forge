import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs/promises';

function trackPageErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  return errors;
}

async function waitForAppReady(page: Page) {
  await page.goto('/');
  // Ensure clean Flow view with starter nodes loaded
  await expect(page.locator('.react-flow__node').first()).toBeVisible({ timeout: 20_000 });
}

test.describe('Satisfactory Forge UI Smoke Suite (D12)', () => {
  test('1. Profile switch reloads mod profile cleanly without errors', async ({ page }) => {
    const errors = trackPageErrors(page);
    await waitForAppReady(page);

    const profileSelect = page.getByLabel('Mod Profile');
    await expect(profileSelect).toBeVisible();
    await expect(profileSelect).toHaveValue('vanilla');

    // Switch to FantisFactory
    await profileSelect.selectOption('fantisfactory');
    await expect(profileSelect).toHaveValue('fantisfactory');
    await expect(page.locator('.react-flow__node').first()).toBeVisible({ timeout: 15_000 });

    // Switch to Satisfactory Plus
    await profileSelect.selectOption('sf_plus');
    await expect(profileSelect).toHaveValue('sf_plus');
    await expect(page.locator('.react-flow__node').first()).toBeVisible({ timeout: 15_000 });

    // Switch back to Vanilla
    await profileSelect.selectOption('vanilla');
    await expect(profileSelect).toHaveValue('vanilla');
    await expect(page.locator('.react-flow__node').first()).toBeVisible({ timeout: 15_000 });

    expect(errors).toEqual([]);
  });

  test('2. Auto-Expand Wizard calculates and inserts a production chain', async ({ page }) => {
    const errors = trackPageErrors(page);
    await waitForAppReady(page);

    const initialCount = await page.locator('.react-flow__node').count();
    expect(initialCount).toBeGreaterThan(0);

    // Open Auto-Expand Wizard
    await page.getByRole('button', { name: /Auto-Expand/i }).click();
    await expect(page.getByRole('button', { name: /Calculate Chain/i })).toBeVisible();

    // Search for Reinforced Iron Plate inside the modal and select it
    const searchInput = page.getByPlaceholder(/Filter items/i);
    await expect(searchInput).toBeVisible();
    await searchInput.fill('Reinforced Iron Plate');
    await page.getByRole('option', { name: /Reinforced Iron Plate/i }).first().click();

    // Calculate chain via HiGHS worker and insert
    await page.getByRole('button', { name: /Calculate Chain/i }).click();
    const insertBtn = page.getByRole('button', { name: /Insert onto Canvas/i });
    await expect(insertBtn).toBeEnabled({ timeout: 20_000 });
    await insertBtn.click();

    // Modal closes and new nodes appear (click Fit View so all inserted nodes are in viewport)
    await expect(insertBtn).toBeHidden();
    await page.getByRole('button', { name: 'Fit View' }).click();
    await expect
      .poll(() => page.locator('.react-flow__node').count(), { timeout: 10_000 })
      .toBeGreaterThan(initialCount);

    expect(errors).toEqual([]);
  });

  test('3. Node Settings popover opens via selected-node button (D9) and right-click', async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await waitForAppReady(page);

    const firstNode = page.locator('.react-flow__node').first();
    await firstNode.click();

    // Selected-node `...` button (D9) becomes visible and opens popover
    const settingsBtn = firstNode.getByTestId('node-settings-btn');
    await expect(settingsBtn).toBeVisible();
    await settingsBtn.click();

    const popover = page.getByTestId('node-settings-popover');
    await expect(popover).toBeVisible();

    // Close with Escape
    await page.keyboard.press('Escape');
    await expect(popover).toBeHidden();

    // Right-click on the same node also opens Node Settings popover
    await firstNode.click({ button: 'right' });
    await expect(popover).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(popover).toBeHidden();

    expect(errors).toEqual([]);
  });

  test('4. Schematic Layout renders canvas, BOM crossings (D11), and unified Settings Layout tab (D10)', async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await waitForAppReady(page);

    // Switch to Schematic Layout tab
    await page.getByRole('tab', { name: /Schematic/i }).click();

    // Wait for canvas to compile and paint with non-zero dimensions
    const canvas = page.locator('canvas').first();
    await expect(canvas).toBeVisible({ timeout: 20_000 });
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(200);
    expect(box!.height).toBeGreaterThan(200);

    // Schematic Build Plan BOM card + Belt Crossings quality row (D11)
    await expect(page.getByText('Schematic Build Plan')).toBeVisible();
    await expect(page.getByTestId('bom-belt-crossings')).toBeVisible();

    // Click Layout Settings shortcut -> opens unified TopBar Settings popover on Layout tab (D10)
    await page.getByRole('button', { name: /Layout Settings/i }).click();
    const settingsPopover = page.getByTestId('settings-popover');
    await expect(settingsPopover).toBeVisible();
    const layoutTab = settingsPopover.getByRole('tab', { name: 'Layout' });
    await expect(layoutTab).toHaveAttribute('aria-selected', 'true');

    // Toggle Load-Balanced mode inside unified Layout tab
    await settingsPopover.getByRole('button', { name: 'Load-Balanced' }).click();
    await expect(canvas).toBeVisible();
    await expect(page.getByTestId('bom-belt-crossings')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('5. Save / Load JSON round-trip preserves the factory graph', async ({ page }) => {
    const errors = trackPageErrors(page);
    await waitForAppReady(page);

    // Fit view first so ReactFlow onlyRenderVisibleElements shows the full starter graph
    await page.getByRole('button', { name: 'Fit View' }).click();

    // Trigger Save Factory JSON and capture downloaded file
    const downloadPromise = page.waitForEvent('download');
    await page.getByTitle('Save Factory JSON').click();
    const download = await downloadPromise;
    const savedPath = await download.path();
    expect(savedPath).toBeTruthy();

    const rawJson = await fs.readFile(savedPath!, 'utf8');
    const parsed = JSON.parse(rawJson) as { graph?: { nodes?: unknown[] } };
    const savedNodeCount = parsed.graph?.nodes?.length ?? 0;
    expect(savedNodeCount).toBeGreaterThanOrEqual(3);

    // Clear canvas -> 0 nodes
    await page.getByTitle('Clear Canvas').click();
    await expect
      .poll(() => page.locator('.react-flow__node').count(), { timeout: 10_000 })
      .toBe(0);

    // Load saved JSON via hidden file input
    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles(savedPath!);

    // Fit view and verify all saved nodes are restored
    await expect(page.locator('.react-flow__node').first()).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Fit View' }).click();
    await expect
      .poll(() => page.locator('.react-flow__node').count(), { timeout: 10_000 })
      .toBe(savedNodeCount);

    expect(errors).toEqual([]);
  });
});
