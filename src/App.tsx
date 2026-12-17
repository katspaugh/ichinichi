import { useCallback, useEffect, useState, useRef } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Calendar } from "./components/Calendar";
import { DayView } from "./components/Calendar/DayView";
import { AppLayout } from "./components/AppLayout";
import { Header } from "./components/Header";
import { AppModals } from "./components/AppModals";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { UpdatePrompt } from "./components/UpdatePrompt";
import { SettingsSidebar } from "./components/SettingsSidebar";
import { SearchOverlay } from "./components/Search";
import { collectLegacyMarkdown, exportNotesAsZip, downloadBlob } from "./services/exportNotes";
import { openLegacyIDBSource } from "./storage/legacyIDBSource";
import { useServiceContext } from "./contexts/serviceContext";
import { AboutModal } from "./components/AppModals/AboutModal";
import { PrivacyPolicyModal } from "./components/AppModals/PrivacyPolicyModal";
import { ResetPasswordModal } from "./components/AppModals/ResetPasswordModal";
import { AuthErrorModal } from "./components/AppModals/AuthErrorModal";
import { SyncStatus } from "./types";
import { AuthState, useAuth } from "./hooks/useAuth";
import { supabase } from "./services/supabase";
import { rewrapCloudKeyring } from "./services/vaultService";
import { storeDeviceEncryptedPassword } from "./storage/vault";
import { AppMode } from "./hooks/useAppMode";
import { useConnectivity } from "./hooks/useConnectivity";
import { usePWA } from "./hooks/usePWA";
import { useAppController } from "./controllers/useAppController";
import { AppModeProvider } from "./contexts/AppModeProvider";
import { ActiveVaultProvider } from "./contexts/ActiveVaultProvider";
import { NoteRepositoryProvider } from "./contexts/NoteRepositoryProvider";
import { RoutingProvider } from "./contexts/RoutingProvider";
import { WeatherProvider } from "./contexts/WeatherProvider";
import { getTodayString, parseDate } from "./utils/date";
import { useDebugMode } from "./hooks/useDebugMode";
import { useDebugKeyring } from "./hooks/useDebugKeyring";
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
    if (parsed && parsed.getFullYear() === year && parsed.getMonth() === month) {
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
  const auth = useAuth();
  const pendingPassword = useRef<string | null>(null);
  // Reset the editor, search and vault only when switching journals.
  return <Journal key={auth.journalId ?? "local"} auth={auth} pendingPassword={pendingPassword} />;
}

function Journal({ auth, pendingPassword }: Parameters<typeof useAppController>[0]) {
  const { routing, appMode, activeVault, notes } = useAppController({ auth, pendingPassword });
  const { needRefresh, updateServiceWorker, dismissUpdate } = usePWA();
  const [isDebug, setDebug] = useDebugMode();
  const debugKeyring = useDebugKeyring(activeVault.keyring, activeVault.activeKeyId, auth.user?.id ?? null, isDebug && auth.authState === AuthState.SignedIn);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTag, setSearchTag] = useState<string | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [weekStartVersion, setWeekStartVersion] = useState(0);

  const { date, year, navigateToDate, navigateToYear, navigateToCalendar } =
    routing;

  const online = useConnectivity();
  const canSync = online && notes.capabilities.canSync;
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

  const { e2eeFactory } = useServiceContext();
  const handleExport = useCallback(async () => {
    if (!notes.repository) return;

    // Best-effort: also pull decryptable notes from the legacy
    // `dailynotes-unified` IDB so users who predate PR #68 don't lose data
    // just because their data hasn't been migrated into RxDB yet.
    let legacyExtras: Record<string, string> | undefined;
    if (activeVault.activeKeyId && activeVault.keyring.size > 0) {
      const source = await openLegacyIDBSource();
      if (source) {
        try {
          const e2ee = e2eeFactory.create({
            activeKeyId: activeVault.activeKeyId,
            getKey: (keyId) => activeVault.keyring.get(keyId) ?? null,
          });
          legacyExtras = await collectLegacyMarkdown(source, e2ee);
        } finally {
          await source.destroy();
        }
      }
    }

    const blob = await exportNotesAsZip(notes.repository, undefined, legacyExtras);
    if (!blob) return;
    const today = new Date().toISOString().slice(0, 10);
    downloadBlob(blob, `ichinichi-export-${today}.zip`);
  }, [notes.repository, activeVault.activeKeyId, activeVault.keyring, e2eeFactory]);

  const signInHandler =
    supabase && !auth.journalId && appMode.mode !== AppMode.Cloud
      ? appMode.switchToCloud
      : undefined;

  const handleSyncClick = useCallback(() => {
    notes.triggerSync({ immediate: true });
  }, [notes]);

  const signOutHandler =
    auth.journalId
      ? activeVault.handleSignOut
      : undefined;

  const handleUpdatePassword = useCallback(
    async (password: string) => {
      const result = await auth.updatePassword(password);
      if (supabase && result.success && auth.user && activeVault.keyring.size) {
        // Use the full merged keyring (minus synthetic "legacy" alias)
        const keysToSync = new Map<string, CryptoKey>();
        for (const [keyId, key] of activeVault.keyring.entries()) {
          if (keyId !== "legacy") {
            keysToSync.set(keyId, key);
          }
        }
        if (keysToSync.size) {
          await rewrapCloudKeyring({
            supabase,
            userId: auth.user.id,
            newPassword: password,
            keyring: keysToSync,
            primaryKeyId: activeVault.activeKeyId,
          });
        }
        // Store new password for session-restore re-wrapping
        void storeDeviceEncryptedPassword(password);
      }
      return result;
    },
    [auth, activeVault.keyring, activeVault.activeKeyId],
  );

  const resetPasswordHandler =
    auth.authState === AuthState.SignedIn && auth.user?.email
      ? () => auth.resetPassword(auth.user!.email!)
      : undefined;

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
    root.dataset.vaultUnlocked = String(activeVault.isVaultUnlocked);
    root.dataset.vaultLocked = String(activeVault.isVaultLocked);
    root.dataset.vaultReady = String(activeVault.isVaultReady);
    root.dataset.vaultHasPassword = String(!!activeVault.authPassword);
  }, [
    activeVault.isVaultUnlocked,
    activeVault.isVaultLocked,
    activeVault.isVaultReady,
    activeVault.authPassword,
  ]);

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
      <AppModeProvider value={appMode}>
        <ActiveVaultProvider value={activeVault}>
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
                      syncStatus={canSync ? notes.syncStatus : auth.journalId ? SyncStatus.Offline : undefined}
                      syncError={canSync ? notes.syncError : undefined}
                      pendingOps={canSync ? notes.pendingOps : undefined}
                      isSaving={notes.isSaving}
                      onMenuClick={handleMenuClick}
                      onSearchClick={handleSearchClick}
                      onSignIn={signInHandler}
                      onSyncClick={canSync ? handleSyncClick : undefined}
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

                {searchOpen && <SearchOverlay
                  key={searchTag ?? "text-search"}
                  open={searchOpen}
                  onClose={handleSearchClose}
                  onSelectDate={navigateToDate}
                  repository={notes.repository}
                  noteDates={notes.noteDates}
                  noteSections={notes.noteSections}
                  tagFilter={searchTag}
                />}

                <SettingsSidebar
                  open={settingsOpen}
                  onOpenChange={setSettingsOpen}
                  onSelectTag={handleTagClick}
                  userEmail={auth.user?.email}
                  isSignedIn={auth.authState === AuthState.SignedIn}
                  onSignIn={signInHandler}
                  onSignOut={signOutHandler}
                  onResetPassword={resetPasswordHandler}
                  commitHash={commitHash}
                  onOpenAbout={handleOpenAbout}
                  onOpenPrivacy={handleOpenPrivacy}
                  onWeekStartChange={handleWeekStartChange}
                  onExport={notes.repository ? handleExport : undefined}
                  isDebug={isDebug}
                  onDebugChange={setDebug}
                  debugKeyring={isDebug ? debugKeyring : undefined}
                />

                <AppModals />
                <AboutModal isOpen={aboutOpen} onClose={() => setAboutOpen(false)} />
                <PrivacyPolicyModal
                  isOpen={privacyOpen}
                  onClose={() => setPrivacyOpen(false)}
                />
                <ResetPasswordModal
                  isOpen={auth.isPasswordRecovery}
                  error={auth.error}
                  onSubmit={handleUpdatePassword}
                  onDismiss={auth.clearPasswordRecovery}
                />
                <AuthErrorModal
                  isOpen={!!auth.hashError}
                  error={auth.hashError}
                  onClose={auth.clearHashError}
                />

                {needRefresh && (
                  <UpdatePrompt
                    onUpdate={updateServiceWorker}
                    onDismiss={dismissUpdate}
                  />
                )}
              </ErrorBoundary>
            </WeatherProvider>
          </NoteRepositoryProvider>
        </ActiveVaultProvider>
      </AppModeProvider>
    </RoutingProvider>
  );
}

export default App;
