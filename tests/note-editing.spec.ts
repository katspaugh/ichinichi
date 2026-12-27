import type { Page } from '@playwright/test';
import { test, expect, getComposer, getEntries } from './fixtures';

test.describe('Note Editing', () => {
  test.beforeEach(async ({ helpers }) => {
    await helpers.clearStorageAndReload();
    await helpers.dismissIntroModal();
    await helpers.setupLocalVault('testpassword123');
  });

  test('can create a note and persist it', async ({ page, helpers }) => {
    const todayDate = helpers.getTodayDate();
    await helpers.openNote(todayDate);

    const composer = getComposer(page);
    await expect(composer).toBeVisible();
    await expect(composer).toHaveAttribute('contenteditable', 'true');

    await helpers.addEntry('Hello, this is my daily note!');
    await helpers.waitForSave();

    // Close and reopen to verify persistence
    await helpers.closeNoteModal();
    await helpers.openNote(todayDate);
    await expect(getEntries(page).first()).toContainText('Hello, this is my daily note!');

    // Reload to verify the entry was stored, not just kept in memory
    await helpers.openNoteWithReload(todayDate);
    await expect(getEntries(page).first()).toContainText('Hello, this is my daily note!');
  });

  for (const [name, leave] of [
    ['pressing Back', (page: Page) => page.goBack()],
    ['switching to another day', (_: Page, helpers: { openNote: (date: string) => Promise<void> }) => helpers.openNote('01-01-2020')],
  ] as const) {
    test(`keeps an unsaved entry after ${name}`, async ({ page, helpers }) => {
      const today = helpers.getTodayDate();
      await helpers.openNote(today);
      await getComposer(page).click();
      await page.keyboard.type('Not saved yet');
      await leave(page, helpers);
      await expect(getComposer(page)).toHaveCount(0);

      await helpers.openNote(today);
      await expect(getEntries(page).first()).toContainText('Not saved yet');
      await expect(getComposer(page)).toHaveText('');
    });
  }

  test('keeps an unsaved entry after a reload', async ({ page, helpers }) => {
    await helpers.openNote(helpers.getTodayDate());
    await getComposer(page).click();
    await page.keyboard.type('Not saved yet');
    await page.reload();
    await expect(getEntries(page)).toHaveText(['Not saved yet']);
    await expect(getComposer(page)).toHaveText('');

    // Stored once, not again on every start
    await page.reload();
    await expect(getEntries(page)).toHaveText(['Not saved yet']);
  });

  test('keeps an unsaved entry after closing the tab', async ({ page, context, helpers }) => {
    await helpers.openNote(helpers.getTodayDate());
    await getComposer(page).click();
    await page.keyboard.type('Not saved yet');
    const url = page.url();
    const closed = page.waitForEvent('close');
    await page.close({ runBeforeUnload: true });
    await closed;

    const newTab = await context.newPage();
    await newTab.goto(url);
    await expect(getEntries(newTab)).toHaveText(['Not saved yet']);
  });

  test('keeps an unfinished edit of an entry after a reload', async ({ page, helpers }) => {
    await helpers.openNote(helpers.getTodayDate());
    await helpers.addEntry('Entry');
    await helpers.waitForSave();
    // Focus without a click, like Tab
    await getEntries(page).first().focus();
    await page.keyboard.press('End');
    await page.keyboard.type(' edited');
    await page.reload();
    await expect(getEntries(page)).toHaveText(['Entry edited']);
  });

  test('keeps an unfinished edit of an entry after closing the tab', async ({ page, context, helpers }) => {
    await helpers.openNote(helpers.getTodayDate());
    await helpers.addEntry('Entry');
    await helpers.waitForSave();
    await getEntries(page).first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' edited');
    const url = page.url();
    const closed = page.waitForEvent('close');
    await page.close({ runBeforeUnload: true });
    await closed;

    const newTab = await context.newPage();
    await newTab.goto(url);
    await expect(getEntries(newTab)).toHaveText(['Entry edited']);
  });

  test('keeps text typed on a past day just before a reload', async ({ page, helpers }) => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    await helpers.openNote(helpers.formatDate(yesterday));
    await helpers.typeInEditor('Written the morning after');
    await page.reload();
    await expect(page.locator('[data-note-editor="content"]')).toHaveText('Written the morning after');
  });

  // Known bug, expected to fail: emptied notes are no longer deleted since the
  // RxDB migration (#68). Nothing calls NoteRepository.delete, so the day keeps
  // its "has note" mark. Remove test.fail() with the fix.
  test('empty note gets deleted', async ({ page, helpers }) => {
    test.fail();
    const todayDate = helpers.getTodayDate();
    await helpers.openNote(todayDate);

    await helpers.addEntry('Temporary content');
    await helpers.waitForSave();

    // Clear the only entry; it saves on blur
    const entry = getEntries(page).first();
    await entry.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await entry.blur();
    await helpers.waitForSave();

    await helpers.closeNoteModal();

    // The day should no longer show "has note" indicator
    const today = new Date();
    const dayOfWeek = today.toLocaleDateString('en-US', { weekday: 'long' });
    const month = today.toLocaleDateString('en-US', { month: 'long' });
    const day = today.getDate();

    const todayCell = page.locator(
      `[role="button"][aria-label*="${dayOfWeek}"][aria-label*="${month} ${day}"]`
    );
    const ariaLabel = await todayCell.getAttribute('aria-label');
    expect(ariaLabel).not.toContain('has note');
  });

  test('navigating to calendar hides the editor', async ({ page, helpers }) => {
    const todayDate = helpers.getTodayDate();
    await helpers.openNote(todayDate);

    const editor = getComposer(page);
    await expect(editor).toBeVisible();

    // Navigate back to year view
    const currentYear = new Date().getFullYear();
    await page.goto(`/?year=${currentYear}`);
    await expect(editor).not.toBeVisible();
  });
});
