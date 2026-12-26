import type { Page } from '@playwright/test';
import { test, expect, getComposer } from './fixtures';

test.describe('Section transform (+typename)', () => {
  test.beforeEach(async ({ helpers }) => {
    await helpers.clearStorageAndReload();
    await helpers.dismissIntroModal();
    await helpers.setupLocalVault('testpassword123');
  });

  async function expectTrumpetHeader(page: Page) {
    const composer = getComposer(page);
    await composer.click();

    await page.keyboard.type('+trumpet');
    await expect(composer).toContainText('+trumpet');
    await page.waitForTimeout(100);

    await page.keyboard.press('Enter');

    const header = composer.locator('[data-section-type="trumpet"]');
    await expect(header).toBeVisible({ timeout: 3000 });
    await expect(header).toHaveText('+trumpet');
  }

  // Known bug, expected to fail: on an empty day the composer mounts after
  // useSectionTransform's effect has run, so its beforeinput listener is never
  // attached. Remove test.fail() with the fix.
  test('typing +trumpet and pressing Enter creates a section header', async ({ page, helpers }) => {
    test.fail();
    await helpers.openNote(helpers.getTodayDate());
    await expectTrumpetHeader(page);
  });

  test('creates a section header when the day already has an entry', async ({ page, helpers }) => {
    await helpers.openNote(helpers.getTodayDate());
    await helpers.addEntry('An earlier entry');
    await expectTrumpetHeader(page);
  });
});
