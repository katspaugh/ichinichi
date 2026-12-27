# What the app does

Taken from the current app's code and tests (`src/`, `tests/`) at `3504b01`, not
from `docs/previous/app-spec.md`. This is the checklist for the rewrite.

- `[x]` works in the new app. Tests cover it, except how it looks: scrolling and
  snapping on phones, and the blink of a finished entry, were only looked at
- `[ ]` not there yet; the brackets name the task of the rewrite plan that adds it.
  "4b" is the second part of Task 4, which comes in its own pull request
- **Differs** marks a deliberate change, with the reason

## Days and editing rules

- [x] One note per day. A day is `DD-MM-YYYY` on the device's own clock.
- [x] Today and yesterday can be edited, whatever they contain.
- [x] An older day can be edited if it was empty when it was opened and is at most
      one calendar month old (31 March reaches back to 28 or 29 February). It stays
      editable while it is open, so the first saved word does not lock it.
- [x] Every other past day is read-only, with a "Read only" badge and a "Jump to
      today" button.
- [x] Future days are closed: not clickable, and their URLs lead to today.
- [x] **Differs:** at midnight the open app moves on by itself. The day before
      yesterday closes, the new day opens, and today's mark moves. The current app
      notices only when something else redraws it.
- [x] **Differs:** the hidden `dailynote_allow_past_edit` override is gone.

## Year calendar

- [x] Twelve months of one year, with previous and next year buttons in the header.
- [x] Today is highlighted. A day with a note has a dot, and ", has note" in its
      accessible label ("Saturday, December 26, 2026, has note").
- [x] Today, days with a note, and empty days of the last month can be opened by
      click, Enter or Space.
- [x] A month's name opens the latest note of that month, and does nothing if there
      is none.
- [x] Weekday names follow the browser's language. The first day of the week comes
      from the saved choice, else the browser's region. Clicking the Sunday label
      switches between Sunday and Monday.
- [x] On a narrow screen the current month is scrolled into view once, and months
      snap while scrolling.
- [x] Clearing a note removes its dot. *(Broken today: `tests/note-editing.spec.ts`
      expects this to fail.)*
- [x] Coloured dots for pinned habits, three at most, in the order they were pinned.
- [ ] Calendar drawn into the HTML at build time, before scripts load. [Task 9]

## Addresses and navigation

- [x] `?date=DD-MM-YYYY` opens a day, `?year=YYYY` opens a year.
- [x] An impossible or future date leads to today, and the address is corrected.
- [x] The old `?month=YYYY-MM` leads to that year.
- [x] A bad year leads to the current one.
- [x] With neither, the app opens today if a day was viewed last, else the
      current year.
- [x] Back and forward work. Every move adds one history entry.
- [x] The logo returns from a day to its year.
- [x] Left and right arrow keys, and the arrow buttons, move between days that have
      a note, plus today. The keys do nothing while text is being edited.
- [x] On touch screens, pulling past the top or bottom of a day does the same.
      Like the arrow keys, it does nothing while the caret is in a text, unless that is
      still empty: the box of today has the caret from the start. The current app also
      leaves a text that is being edited. [Tried in Chromium, not yet on an iPhone]
- [x] A month sidebar beside the day: other months (this month leads to today,
      others to their latest note), back to the year, and collapse, which is
      remembered.
- [x] **Differs:** the day view is never closed. Signing out puts the account's notes
      aside on the device and opens a fresh journal; signing in brings them back.

## A day's entries

- [x] A note is a list of entries. Each starts with a rule that carries its time:
      `<hr data-timestamp data-label contenteditable="false">`.
- [x] Today shows a box for a new entry on top, then saved entries, newest first,
      each with its time.
- [x] The tick button or Cmd/Ctrl+Enter finishes an entry and empties the box. So do
      ten minutes without typing, and leaving the day.
- [x] The finished entry blinks once.
- [x] A blank box is never saved.
- [x] `n` moves to the box when nothing is being typed. The box is focused when the
      day opens.
- [x] Entries are edited in place.
- [x] Backspace in an emptied entry removes it and moves to its neighbour, unless it
      is the only one.
- [x] A read-only day shows its entries without the box, or "Nothing written on this
      day." **Differs:** the oldest entry comes first. Only today has the newest on top.
- [x] Yesterday, and an older empty day, open as one free-form text with the entry
      times drawn on its rules, and a writing prompt while empty.
- [x] The header shows the full date and the moon's phase.
- [x] **Differs:** text in the box is saved while it is typed. The current app keeps
      it only in the page until the entry is finished, so a crash loses it. An
      entry's time is therefore when writing began, and hiding the page no longer
      needs to empty the box.
- [x] **Differs:** if midnight passes while something is being written, the layout stays.
      Text in the box for a new entry keeps it until that entry is finished, or ten
      minutes pass without a key. Other text keeps it until the caret leaves it. Then
      the day becomes free-form, like any yesterday.
- [x] **Differs:** Escape leaves an entry and keeps its text. Today it leaves the text
      on screen but does not save it.
- [x] Deleted notes with a Restore button.
- [x] **Differs:** clearing a note deletes it, and that does not lock the day. The rules
      above still hold: a blank day older than a month is read-only, but its note can be
      restored. Restore brings back what a note was before it was cleared at once, or before
      somebody began to delete it letter by letter. Adding text, a pause of a minute or
      closing the app in between begins anew.
- [x] **Differs:** the offer to restore stands under the date, not at the end of its row,
      where a long date and "Read only" leave no room for it.

## Editor

- [x] Cmd/Ctrl with B, I, U.
- [x] Cmd/Ctrl with Shift+X for strikethrough, with Shift+M for inline code. **Differs:**
      Shift+M does not work across several lines, and keeps other marks in the code.
- [x] Shift+Enter makes a line break.
- [x] An address becomes a link once a space or Enter follows it, and the caret stays
      where it was. Links open in a new tab. Known sites get a small icon that is
      built in, not fetched. **Differs:** punctuation after an address is not part of the
      link, only the address that was just completed becomes one, and icons go by the
      whole name of the site. Links that do not lead to the web do not open.
- [x] A line `+name` followed by Enter becomes a coloured section header with a new
      line under it. The colour depends only on the name.
- [x] This also works in the first entry of an empty day. *(Broken today:
      `tests/section-transform.spec.ts`.)*
- [x] In free-form text, a header that no longer reads `+name` becomes plain again.
- [x] A change from elsewhere is applied around the caret.
- [x] **Differs:** it is applied while typing too, and both texts are kept. Today it is
      ignored for two seconds and then overwritten.
- [x] Only known tags and attributes are ever put on the page. Scripts, event
      handlers, styles, frames, forms and image addresses are dropped.

## Images

- [x] Added by the toolbar button, by pasting, or by dropping a file.
- [x] An image above 2 MB is scaled to at most 3000 px and compressed: PNG if it has
      transparency, else JPEG.
- [x] Width and height are stored, so text does not jump while an image loads.
- [x] An image that cannot be read shows "Failed to load image".
- [x] Opening the phone's camera or picker does not disturb the entry being written.
- [x] **Differs:** an image appears on its own line after the caret's line once it is
      safely stored. An empty line with the caret stays below it, to go on writing.
      There is no placeholder, so closing the browser halfway leaves no broken image in
      the note, and the browser asks before that.
- [x] **Differs:** formats that can carry scripts, such as SVG, are converted to PNG.
- [x] **Differs:** several files can be added at once. A file that cannot be added is
      named in a message with its reason, and the text stays as it was.
- [x] **Differs:** an image that is not on this device yet keeps its space and says so.
      It is looked for again when sync starts and when the app is opened again. One
      that arrives but does not fit on this device is shown, and a message says so.
- [x] **Differs:** a file dropped beside the text is added at the end, and does not
      replace the app in its tab. On a day that is read only, a message says so.
- [ ] A line that shows where a dragged image will land. [Later]
- [ ] Photos shared from other apps on the phone. [Task 9, with the PWA]

## Saving

- [x] There is no save button for the note. **Differs:** a save starts at once, not
      after half a second. One save runs at a time, and later typing goes into the next.
- [x] Leaving a day or hiding the page does not lose the last words.
- [x] **Differs:** if the page goes away within the few milliseconds that storing takes,
      or while storing fails, the unsaved text is kept in `localStorage`, encrypted.
      The next start stores it. If that is full too, the browser asks before closing.
- [x] Closing the journal, for example at sign-out, waits for running saves.
- [x] Editing text keeps the day's weather. *(Listed as a bug by the revamp stream.)*
- [x] A note that cannot be read says so, cannot be overwritten, and is tried again when
      it changes. *(Rows that cannot be decrypted are skipped for good today.)*
- [x] **Differs:** a save that fails says so on every screen, keeps the text and is
      retried. The current app does not show the failure on today's page.
- [x] A day is read again when the page is seen again, because a tab that slept may
      have missed changes.
- [x] **Differs:** if two devices changed the same place, both versions stay and the app
      says so.

## Look, settings and messages

- [x] Themes: system, light, dark. The choice is applied before the first paint.
- [x] Settings slide in from the menu button and close with Escape, the cross, or a
      click outside.
- [x] Week start.
- [x] Privacy policy, about, and the version, which links to its commit.
- [ ] **Differs:** the privacy text says what is true for this app: notes are encrypted on
      the device, what the server still sees, and who gets a position for the weather.
      [Written. The owner has to approve the wording]
- [x] About shows the introduction's small preview, too.
- [x] The first visit without parameters shows an introduction once. It fills the
      screen on phones.
- [x] The introduction's small preview of a calendar and a note.
- [x] The shell never scrolls.
- [ ] On iPhones it stays in place above the keyboard. [Built, to be checked on an iPhone]
- [x] A crash in one part shows a message there, with a way to try again.
- [x] Preferences keep their current names in `localStorage`. They hold no note text.
- [x] **Differs:** notes are encrypted before they are stored on the device. The first
      start makes the keys, which cannot be copied out of the browser.
- [x] Weather beside the date, with settings for on or off, location and temperature
      unit. They keep their current names in `localStorage`.
- [x] Until the user shares a location, the main city of their time zone is used.
- [x] **Differs:** after "Use current location", and only then, the browser asks for it.
      On the web the current app's security policy refuses without asking.
- [x] Weather alone does not make a note. It is saved once the day has one.
- [x] **Differs:** the note keeps its first weather. Only a change of place or unit by the
      user replaces it, after a reload too if the user was offline. Today every new forecast does, so two devices would keep
      overwriting each other.
- [x] **Differs:** a shared location is rounded to about 10 km before it is used, stored or
      sent. Today the weather service and `localStorage` get the exact one. An exact one
      that the current app stored is replaced by the rounded one at the first start.
- [x] **Differs:** without a forecast nothing is shown, and it is tried again after 30
      seconds, then less often, and as soon as the page is seen or online again.
- [x] **Differs:** a refused location is said in the settings. Today nothing happens.
- [x] **Differs:** switched off, nothing is asked for, and the location button is disabled.
- [x] Export as Markdown, one file for each note, with the same names and text as today.
- [x] **Differs:** the archive has the images, and notes show them. Today a comment with an
      internal number takes their place.
- [x] **Differs:** notes, images and versions from other devices that could not be read
      are listed in the settings and in `not-exported.txt`. Today they are left out silently.
- [x] **Differs:** without notes it says "No notes to export". Today it says "Exported!",
      but saves nothing.
- [x] The app opens and works offline after the first visit, and can be installed.
- [x] It says when a new version is there. Later or Update; updating reloads all tabs.
- [x] **Differs:** a version that arrives after Later is announced again.
- [ ] Sharing pictures to the installed app. [After images, Task 4b]
- [ ] Debug mode and the key inspector. [Not planned]

## Search

- [x] Cmd/Ctrl+K and the button in the header open it. Escape or a click beside it
      closes it, and the focus goes back to where it was. Until then Tab stays inside.
- [x] Finds text without regard to capitals, the newest day first, with the text around
      the match. A search for a section type lists its days, and can be narrowed.
- [x] Arrow keys and Enter, or a click, open a day.
- [x] **Differs:** the first search reads all notes, which takes about a second for 3000
      of them, and says so. They stay in memory only. After that a search starts with
      each letter, not 300 ms later, and needs no progress bar.
- [x] **Differs:** results follow changes while the search is open. If a changed note
      cannot be read, a message says that something may be missing, with "Try again".
- [x] **Differs:** a word of which a part is bold or a link is found as one word.
- [x] **Differs:** the count is that of all matches. The first 50 are drawn, and more
      while scrolling.
- [x] **Differs:** 20 characters are shown before the match, not 50. On a phone the match
      was cut off.

## Habits

- [x] The settings list the section types of all notes with their number of days. A
      click searches for that type.
- [x] **Differs:** a switch beside each type pins it as a habit. The current app lost
      its switches, so nothing can be pinned there any more. A list pinned earlier is
      taken over. It stays where it is, readable, because the current app uses it.
- [x] **Differs:** the list of pinned habits is stored encrypted. If it cannot be read or
      stored, the settings say so, with "Try again". A list that cannot be read is kept
      until the user starts a new one.
- [x] Beside today's date: for how many days in a row each habit was done. A streak
      lasts until the day is over.
- [x] **Differs:** the streaks come before the weather, not after it. One list sets the
      order of the settings and of the header.
- [x] Chips under the box for a new entry start a section there. The chip of a habit
      that was done today is filled.

## Activity tags

- [x] Off until the user switches them on in the settings. Before that nothing is
      downloaded and no worker is started. Switching them off ends the model.
- [x] The same model, revision, activities and threshold as today, in a worker.
- [x] What was found counts as a section type: in the settings, streaks, dots and
      search. Only the year in view is looked at, the newest day first.
- [x] Results are stored encrypted, each as soon as it is there. After a restart only
      new or changed notes are looked at, or all when the user has a new section type.
- [x] After a failure it pauses, says why, and goes on where it was with "Try again",
      also when another year is opened meanwhile. Stored results that cannot be read
      are found again.
- [x] The consent is the setting of the current app, so it counts in both.
- [x] Switching them off keeps the encrypted results on the device, for the next time.
- [x] When a device joins an account the consent stays, and the notes are looked at once
      more: results are encrypted for one journal and are not taken along.
- [x] Two open tabs each look at the notes. The one that stores a year last wins.
- [x] **Differs:** results of the current app cannot be read, because they are encrypted
      with its key. Each year is looked at once more.
- [x] **Differs:** an edit is looked at three seconds later and does not interrupt the
      model. Today every save starts the analysis again.
- [x] **Differs:** they have a section of their own in the settings, above the habits.

## Account and sync

- [x] Sign-up, sign-in, sign-out and password reset, from the header and the settings.
- [x] Messages for a wrong password, a known address, an unconfirmed email, too many
      tries, an old link, and no connection.
- [x] Without a server in the build settings, nothing of accounts or sync is shown.
- [x] An ended session leaves the notes open. The header asks to sign in again.
- [x] Sync status in the header, and sync on click.
- [x] **Differs:** the first sign-up shows a recovery key that has to be typed back.
      Nothing is sent before that. The current app has no recovery key.
- [x] **Differs:** a password needs 12 characters and is checked for strength. A new
      device asks for it, or for the recovery key; there is no separate vault screen.
- [x] **Differs:** after a password reset, other devices need the recovery key or the
      earlier password once.
- [x] **Differs:** signing in asks before it adds notes that are already on the device,
      and signing out says first how many notes are not synced. Pinned habits come along
      with the notes. They are not synced: each device has a list of its own.
- [x] What is written is sent after three seconds without a keystroke, after half a minute
      of typing without a pause, or when the page is hidden. Until then the header says
      "Saved".
- [x] **Differs:** the header says "Not synced" where it said "Sync error",
      and a click then explains what to do. "Other tab" means that another tab syncs.
      "Saving..." and "Decrypting..." are gone.
- [x] Moving existing notes over.
- [x] **Differs:** where the old app was used, the first start offers to copy its notes, after
      the introduction and never above another dialog. It says that the old ones stay as they
      are and that the import stays in the settings. "Not now" and a finished import are
      remembered in this browser. If it was only closed, or the page closed while copying, or
      something could not be stored or fetched, the next start offers it again. Where nothing was left behind, nothing is shown.
- [x] The settings have "Copy earlier notes" only where that may bring something: not where the
      old app was never used, nor once everything has been copied. If an account was used here,
      everything includes the notes of that account.
- [x] **Differs:** if somebody had an account, the offer leads to the usual sign-in instead.
      Notes that are on the device can also be copied without it. A build that does not know
      the old server says so.
- [x] **Differs:** an account of the old app moves at its first sign-in. The user enters the
      email and password of the old app, chooses a new password and keeps the recovery key.
      Then the notes of the account and of this device are copied without another question,
      unless some are locked or belong to somebody else. The old account is only read.
- [x] **Differs:** the old password goes to the old server only after the new one has refused
      it, and unasked only in a browser where the old app had an account and this app has
      none. Elsewhere the user has to press "Yes, bring my notes". The old password cannot be
      chosen again.
- [x] **Differs:** where the build knows the old server, the message after "Forgot password?"
      says that no link comes for an account of the old app, and what to do.
