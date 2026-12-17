import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Calendar } from "./components/Calendar";
import { DayView } from "./components/Calendar/DayView";
import { AppLayout } from "./components/AppLayout";
import { Header } from "./components/Header";
import { SyncEndedModal } from "./components/AppModals/SyncEndedModal";
import { IntroModal } from "./components/AppModals/IntroModal";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { UpdatePrompt } from "./components/UpdatePrompt";
import { SettingsSidebar } from "./components/SettingsSidebar";
import { SearchOverlay } from "./components/Search";
import { exportNotesAsZip, downloadBlob } from "./services/exportNotes";
import { AboutModal } from "./components/AppModals/AboutModal";
import { PrivacyPolicyModal } from "./components/AppModals/PrivacyPolicyModal";
import { usePWA } from "./hooks/usePWA";
import { useAppController } from "./controllers/useAppController";
import { NoteRepositoryProvider } from "./contexts/NoteRepositoryProvider";
import { RoutingProvider } from "./contexts/RoutingProvider";
import { WeatherProvider } from "./contexts/WeatherProvider";
import { getTodayString, parseDate } from "./utils/date";
import { useDebugMode } from "./hooks/useDebugMode";
import { usePinnedHabits } from "./hooks/usePinnedHabits";
import { habitMarksOn } from "./utils/habits";
import calendarStyles from "./components/Calendar/Calendar.module.css";

function getLatestNoteInMonth(
  noteDates: Set<string>,
  year: number,
  month: number,
): string | null {
  const notesInMonth: string[] = [];

  for (const dateStr of noteDates) {
    const parsed = parseDate(dateStr);
    if (
      parsed &&
      parsed.getFullYear() === year &&
      parsed.getMonth() === month
    ) {
      notesInMonth.push(dateStr);
    }
  }

  notesInMonth.sort((a, b) => {
    const dateA = parseDate(a);
    const dateB = parseDate(b);
    if (!dateA || !dateB) return 0;
    return dateA.getTime() - dateB.getTime();
  });

  return notesInMonth.at(-1) ?? null;
}

function App() {
  const {
    routing,
    notes,
    vault,
    journal,
    switchJournal,
    showSyncNotice,
    dismissSyncNotice,
  } = useAppController();
  const { needRefresh, updateServiceWorker, dismissUpdate } = usePWA();
  const [isDebug, setDebug] = useDebugMode();
  const [settingsOpen, setSettingsOpen] = useState<boolean | "backup">(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTag, setSearchTag] = useState<string | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [weekStartVersion, setWeekStartVersion] = useState(0);

  const { date, year, navigateToDate, navigateToYear, navigateToCalendar } =
    routing;

  const isDayView = date !== null;
  const commitHash = __COMMIT_HASH__;

  const handleReturnToYear = useCallback(() => {
    navigateToCalendar(year);
  }, [navigateToCalendar, year]);

  // Pinned habits done per day, for the calendar's hue dots
  const { pinned: pinnedHabits } = usePinnedHabits();
  const habitsFor = useCallback(
    (targetDate: string) =>
      habitMarksOn(notes.noteSections, pinnedHabits, targetDate),
    [notes.noteSections, pinnedHabits],
  );

  const handleCalendarMonthClick = useCallback(
    (targetYear: number, targetMonth: number) => {
      const latestNote = getLatestNoteInMonth(
        notes.noteDates,
        targetYear,
        targetMonth,
      );
      if (!latestNote) return;
      navigateToDate(latestNote);
    },
    [notes.noteDates, navigateToDate],
  );

  const handleDayViewMonthChange = useCallback(
    (targetYear: number, targetMonth: number) => {
      const now = new Date();
      const isCurrentMonth =
        targetYear === now.getFullYear() && targetMonth === now.getMonth();

      if (isCurrentMonth) {
        navigateToDate(getTodayString());
        return;
      }

      const latestNote = getLatestNoteInMonth(
        notes.noteDates,
        targetYear,
        targetMonth,
      );
      if (!latestNote) return;
      navigateToDate(latestNote);
    },
    [notes.noteDates, navigateToDate],
  );

  const handleMenuClick = useCallback(() => {
    setSettingsOpen(true);
  }, []);

  const handleSearchClick = useCallback(() => {
    setSearchTag(null);
    setSearchOpen(true);
  }, []);

  const handleTagClick = useCallback((tag: string) => {
    setSettingsOpen(false);
    setSearchTag(tag);
    setSearchOpen(true);
  }, []);

  const handleSearchClose = useCallback(() => {
    setSearchOpen(false);
  }, []);

  const handleOpenAbout = useCallback(() => {
    setSettingsOpen(false);
    setAboutOpen(true);
  }, []);

  const handleOpenPrivacy = useCallback(() => {
    setSettingsOpen(false);
    setPrivacyOpen(true);
  }, []);

  const handleWeekStartChange = useCallback(() => {
    setWeekStartVersion((value) => value + 1);
  }, []);

  const handleExport = useCallback(async () => {
    if (!notes.repository) return;

    const blob = await exportNotesAsZip(notes.repository);
    if (!blob) return;
    const today = new Date().toISOString().slice(0, 10);
    downloadBlob(blob, `ichinichi-export-${today}.zip`);
  }, [notes.repository]);

  // ⌘K / Ctrl+K global shortcut to open search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        handleSearchClick();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSearchClick]);

  useEffect(() => {
    requestAnimationFrame(() => {
      document.documentElement.classList.remove("no-transition");
    });
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    root.dataset.vaultUnlocked = String(!!notes.db);
    root.dataset.vaultReady = String(!!notes.db);
  }, [notes.db]);

  const headerNav = isDayView ? null : (
    <>
      <button
        className={calendarStyles.navButton}
        onClick={() => navigateToYear(year - 1)}
        aria-label="Previous year"
      >
        <ChevronLeft className={calendarStyles.navIcon} />
      </button>
      <span className={calendarStyles.year}>{year}</span>
      <button
        className={calendarStyles.navButton}
        onClick={() => navigateToYear(year + 1)}
        aria-label="Next year"
      >
        <ChevronRight className={calendarStyles.navIcon} />
      </button>
    </>
  );

  return (
    <RoutingProvider value={routing}>
      <NoteRepositoryProvider value={notes}>
        <WeatherProvider>
          <ErrorBoundary
            fullScreen
            title="Ichinichi ran into a problem"
            description="Refresh the app to continue, or try again to recover."
            resetLabel="Reload app"
            onReset={() => window.location.reload()}
          >
            <AppLayout
              header={
                <Header
                  onLogoClick={isDayView ? handleReturnToYear : undefined}
                  isSaving={notes.isSaving}
                  onMenuClick={handleMenuClick}
                  onSearchClick={handleSearchClick}
                >
                  {headerNav}
                </Header>
              }
            >
              {isDayView && date ? (
                <DayView
                  weekStartVersion={weekStartVersion}
                  date={date}
                  noteDates={notes.noteDates}
                  hasNote={notes.hasNote}
                  habitsFor={habitsFor}
                  onDayClick={navigateToDate}
                  onMonthChange={handleDayViewMonthChange}
                  onReturnToYear={handleReturnToYear}
                  content={notes.content}
                  onChange={notes.setContent}
                  hasEdits={notes.hasEdits}
                  isSaving={notes.isSaving}
                  isDecrypting={notes.isDecrypting}
                  isContentReady={notes.isContentReady}
                  isOfflineStub={notes.isOfflineStub}
                  isSoftDeleted={notes.isSoftDeleted}
                  onRestore={notes.restoreNote}
                  noteError={notes.noteError}
                />
              ) : (
                <Calendar
                  weekStartVersion={weekStartVersion}
                  year={year}
                  hasNote={notes.hasNote}
                  habitsFor={habitsFor}
                  onDayClick={navigateToDate}
                  onMonthClick={handleCalendarMonthClick}
                />
              )}
            </AppLayout>

            {searchOpen && (
              <SearchOverlay
                key={searchTag ?? "text-search"}
                open={searchOpen}
                onClose={handleSearchClose}
                onSelectDate={navigateToDate}
                repository={notes.repository}
                noteDates={notes.noteDates}
                noteSections={notes.noteSections}
                tagFilter={searchTag}
              />
            )}

            <SettingsSidebar
              open={!!settingsOpen}
              focusBackup={settingsOpen === "backup"}
              onOpenChange={setSettingsOpen}
              onSelectTag={handleTagClick}
              commitHash={commitHash}
              onOpenAbout={handleOpenAbout}
              onOpenPrivacy={handleOpenPrivacy}
              onWeekStartChange={handleWeekStartChange}
              onExport={notes.repository ? handleExport : undefined}
              isDebug={isDebug}
              onDebugChange={setDebug}
              journal={journal}
              onSwitchJournal={switchJournal}
              warning={
                notes.recoveryWarning ||
                (vault.hasVault && vault.requiresPassword)
              }
              onUnlockLegacy={
                vault.hasVault && vault.requiresPassword
                  ? vault.unlock
                  : undefined
              }
            />

            {showSyncNotice && (
              <SyncEndedModal
                onDismiss={dismissSyncNotice}
                onBackup={() => {
                  dismissSyncNotice();
                  setSettingsOpen("backup");
                }}
              />
            )}
            <IntroModal
              isOpen={routing.showIntro}
              onDismiss={routing.dismissIntro}
            />
            <AboutModal
              isOpen={aboutOpen}
              onClose={() => setAboutOpen(false)}
            />
            <PrivacyPolicyModal
              isOpen={privacyOpen}
              onClose={() => setPrivacyOpen(false)}
            />
            {needRefresh && !showSyncNotice && (
              <UpdatePrompt
                onUpdate={updateServiceWorker}
                onDismiss={dismissUpdate}
              />
            )}
          </ErrorBoundary>
        </WeatherProvider>
      </NoteRepositoryProvider>
    </RoutingProvider>
  );
}

export default App;
