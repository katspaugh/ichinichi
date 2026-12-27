# Ichinichi App Spec

> About the app from before December 27, 2026, in `src`. For the present one see
> [architecture.md](../architecture.md) and [encryption.md](../encryption.md).

What the app does today, with pointers to the code. For storage and sync see
[data-flow.md](./data-flow.md); for keys see [key-derivation.md](./key-derivation.md).

## Notes and dates

- One note per day. Dates are `DD-MM-YYYY` strings in local device time.
- A note is sanitized HTML with an `updatedAt` time and optional weather.
- Future days cannot be opened.

A note can be edited when any of these is true (`src/utils/noteRules.ts`):

- it is today's or yesterday's note;
- the note is empty and the day is at most one calendar month old;
- the device setting `dailynote_allow_past_edit` is on.

## Views and URLs

- `?date=DD-MM-YYYY` opens a day. An invalid or future date redirects to today.
- `?year=YYYY` opens the year calendar.
- With no parameters, the app opens the last used view: the year calendar or
  today. On first run it shows the intro over the calendar.
- If the user has signed in on this device before and cloud mode is on, a day
  opens only while signed in.

Previous and next move between days with notes, plus today: arrow buttons, the
left and right keys when not editing, or pulling past the edge of the note.

Code: `src/hooks/useUrlState.ts`, `src/utils/urlState.ts`,
`src/utils/noteNavigation.ts`, `src/hooks/useOverscrollNavigation.ts`

## Writing

`src/components/Calendar/DayViewLayout.tsx` picks the view for a day:

- **Today and read-only past days** use `NoteLogView`: a list of entries. Today
  also has a composer for a new entry. The entry is saved with the check button,
  with Cmd/Ctrl+Enter, after 10 minutes without typing, or when the user leaves the page.
- **Editable past days** use `NoteEditor`, a single editor.

Note changes are written to local storage after 500 ms. HTML is sanitized before
upload, after download and when entries are shown (`src/utils/sanitize.ts`).
Today's weather is stored with the note when weather is shown.

Clearing a note leaves an empty note behind; nothing deletes it automatically.

### Images

`NoteEditor` takes pasted and dropped images, the composer has a photo button.
Images are compressed and stored as attachments. The note
holds only `<img data-image-id>`; the URL is resolved when the note is shown.

Code: `src/components/NoteEditor/useInlineImages.ts`, `src/utils/imageUrlManager.ts`

## Modes and dialogs

- **Local** is the default and needs no account.
- **Cloud** is on while the user is signed in through Supabase.

Dialogs are chosen in `src/hooks/useVaultUiState.ts`: intro on first run, the
offer to sync after the first note, a password prompt when the local vault
cannot open on its own, sign-in, and vault errors.

## Automatic activity tags

Settings offers on-device activity detection, disabled by default per device.
Enabling it downloads the pinned q8 DeBERTa v3 xsmall zero-shot model (87 MB of weights, about 90 MB total) from
Hugging Face, plus a self-hosted WASM runtime. Model assets use the browser cache;
notes are never sent to a model API. Completed entry predictions and content/model
fingerprints are checkpointed after each entry, encrypted with the active vault
key and scoped to the repository and year. No note text is stored in this cache.
Reloading resumes from the first unfinished or changed entry; unchanged completed
entries do not load the model. Turning detection off cancels the worker and hides
inferred results; encrypted checkpoints and model downloads remain cached.

The model runs zero-shot classification in a module worker using Transformers.js.
It scores activity descriptions for trumpet, trombone, piano, guitar, meditation,
running, singing, yoga, swimming, cycling, reading and dreams, plus custom explicit
section types found in the selected year's notes. A label requires a score of at
least 0.85 on a chunk of the entry. Long entries are split into bounded chunks
rather than silently truncated. These scores are estimates, not calibrated
probabilities; the model is English-focused and may misinterpret negation,
other people's activities, and unusual wording.

The colored Settings list counts distinct non-deleted note dates in the selected
year. Tag rows are buttons: selecting one closes Settings and opens the existing
search overlay with all entries belonging to that exact tag in the selected year,
newest first. Membership includes inferred activities and explicit sections rather
than literal tag-word matches. The search field narrows this list by text; selecting
a result opens its date. Escape closes it, and normal search starts without a tag
filter. Per-tag pin toggles are removed; existing calendar pin preferences remain
compatible. Existing and synced entries are analyzed without
rewriting notes. Edits reclassify changed content and deletion removes counts.
Explicit `+sections` always count even with detection disabled. Predictions are
restored from encrypted checkpoints for unchanged entries. Changes to content,
candidates, model revision, or analysis version invalidate matching cached results.
Unchanged RxDB emissions do not restart analysis. Changing the repository, year,
or disabling the feature prevents stale results from appearing. Settings shows
completed results as they arrive, passage/activity progress within each entry,
and a retry button after errors. A silent worker times out after two minutes;
retrying retains completed checkpoints. Notes are processed newest first and
sentences are packed into passages of at most 100 words to reduce inference calls.
No phrase classifier runs in the background when the feature is off.
