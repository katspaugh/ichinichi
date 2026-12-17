import { reportError } from "../../utils/errorReporter";
import { useState, useCallback, useEffect, useRef } from "react";
import {
  Upload,
  Moon,
  Sun,
  Monitor,
  MapPin,
  LocateFixed,
  Shield,
  Info,
  GitBranch,
  ChevronRight,
  ExternalLink,
  Download,
  X,
  Bug,
} from "lucide-react";
import { useTheme } from "@/hooks/useTheme";
import type { ThemePreference } from "@/services/themePreferences";
import { getWeekdayOptions, setWeekStartPreference } from "@/utils/date";
import { useWeatherContext } from "@/contexts/weatherContext";
import { useAutoTagsEnabled } from "@/hooks/useAutoTagsEnabled";
import { useNoteRepositoryContext } from "@/contexts/noteRepositoryContext";
import { useHabits } from "@/hooks/useHabits";
import { useBackup } from "../../hooks/useBackup";
import styles from "./SettingsSidebar.module.css";

interface SettingsSidebarProps {
  open: boolean;
  focusBackup?: boolean;
  onOpenChange: (open: boolean) => void;
  journal: string;
  onSwitchJournal?: () => void;
  warning: boolean;
  onUnlockLegacy?: (password: string) => Promise<boolean>;
  commitHash: string;
  onOpenAbout?: () => void;
  onOpenPrivacy?: () => void;
  onWeekStartChange?: () => void;
  onExport?: () => Promise<void>;
  onSelectTag: (tag: string) => void;
  isDebug?: boolean;
  onDebugChange?: (next: boolean) => void;
}

type WeatherState = ReturnType<typeof useWeatherContext>["state"];

function SettingsHeader({ onClose }: { onClose: () => void }) {
  return (
    <div className={styles.header}>
      <h2 className={styles.title}>Settings</h2>
      <button
        className={styles.closeButton}
        type="button"
        onClick={onClose}
        aria-label="Close settings"
      >
        <X className={styles.closeIcon} />
      </button>
    </div>
  );
}

function AppearanceSection({
  theme,
  onThemeChange,
}: {
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
}) {
  return (
    <div className={styles.section}>
      <p className={styles.sectionLabel}>Appearance</p>
      <div className={styles.segmentedControl}>
        <button
          className={styles.segmentButton}
          type="button"
          data-active={theme === "dark"}
          onClick={() => onThemeChange("dark")}
        >
          <Moon className={styles.segmentIcon} />
          Dark
        </button>
        <button
          className={styles.segmentButton}
          type="button"
          data-active={theme === "light"}
          onClick={() => onThemeChange("light")}
        >
          <Sun className={styles.segmentIcon} />
          Light
        </button>
        <button
          className={styles.segmentButton}
          type="button"
          data-active={theme === "system"}
          onClick={() => onThemeChange("system")}
        >
          <Monitor className={styles.segmentIcon} />
          Auto
        </button>
      </div>
    </div>
  );
}

function CalendarSection({
  weekStart,
  onWeekStartChange,
}: {
  weekStart: number;
  onWeekStartChange: (dayIndex: number) => void;
}) {
  return (
    <div className={styles.section}>
      <p className={styles.sectionLabel}>Calendar</p>
      <div className={styles.toggleRow}>
        <span className={styles.rowLabel}>Week starts with</span>
        <div className={styles.unitToggle}>
          <button
            className={styles.unitButton}
            type="button"
            data-active={weekStart === 0}
            onClick={() => onWeekStartChange(0)}
          >
            Sun
          </button>
          <button
            className={styles.unitButton}
            type="button"
            data-active={weekStart === 1}
            onClick={() => onWeekStartChange(1)}
          >
            Mon
          </button>
        </div>
      </div>
    </div>
  );
}

export function AutoTagsSection({
  onSelectTag,
}: {
  onSelectTag: (tag: string) => void;
}) {
  const { sectionTypes } = useHabits();
  const { enabled, setEnabled } = useAutoTagsEnabled();
  const { autoTagStatus, retryAutoTags } = useNoteRepositoryContext();

  return (
    <div className={styles.section}>
      <p className={styles.sectionLabel}>Auto tags</p>
      <div className={styles.toggleRow}>
        <span>On-device activity detection</span>
        <button
          className={styles.switch}
          type="button"
          role="switch"
          aria-label="Enable on-device auto tags"
          aria-checked={enabled}
          data-checked={enabled}
          onClick={() => setEnabled(!enabled)}
        >
          <span className={styles.switchThumb} />
        </button>
      </div>
      <p className={styles.habitEmpty}>
        English model, ~90 MB + runtime. Entries stay on-device.
      </p>
      {enabled && (
        <p
          className={`${styles.habitEmpty} ${styles.analysisProgress}`}
          role="status"
          aria-live="polite"
        >
          {autoTagStatus?.message || "Preparing model…"}
        </p>
      )}
      {enabled && autoTagStatus?.phase === "error" && (
        <button type="button" onClick={retryAutoTags}>
          Retry activity detection
        </button>
      )}
      {sectionTypes.length === 0 ? (
        <p className={styles.habitEmpty}>No activity tags yet.</p>
      ) : (
        sectionTypes.map((section) => (
          <button
            key={section.type}
            type="button"
            className={`${styles.toggleRow} ${styles.tagRow}`}
            aria-label={`${section.type} ${section.days === 1 ? "1 day" : `${section.days} days`}`}
            onClick={() => onSelectTag(section.type)}
          >
            <span className={styles.habitLabel}>
              <span
                className={styles.habitSwatch}
                data-hue-slot={section.slot}
                aria-hidden="true"
              />
              <span className={styles.habitName}>{section.type}</span>
              <span className={styles.habitCount}>
                {section.days === 1 ? "1 day" : `${section.days} days`}
              </span>
            </span>
          </button>
        ))
      )}
    </div>
  );
}

function WeatherSection({
  weatherState,
  isRefreshing,
  onRefreshLocation,
  onTempUnitChange,
  onShowWeatherChange,
}: {
  weatherState: WeatherState;
  isRefreshing: boolean;
  onRefreshLocation: () => void;
  onTempUnitChange: (unit: "auto" | "C" | "F") => void;
  onShowWeatherChange: (next: boolean) => void;
}) {
  const showWeather = weatherState.showWeather;

  return (
    <div className={styles.section}>
      <p className={styles.sectionLabel}>Weather</p>
      <div className={styles.locationRow}>
        <div className={styles.locationField}>
          <MapPin className={styles.locationIcon} />
          <span className={styles.locationText} aria-busy={isRefreshing}>
            {isRefreshing
              ? "Updating location…"
              : weatherState.locationLabel || "Location unavailable"}
          </span>
        </div>
        <button
          className={styles.iconButton}
          type="button"
          onClick={onRefreshLocation}
          disabled={isRefreshing}
          aria-label="Use current location"
        >
          <LocateFixed className={styles.refreshIcon} />
        </button>
      </div>

      <div className={styles.toggleRow}>
        <span className={styles.rowLabel}>Temperature unit</span>
        <div className={styles.unitToggle}>
          <button
            className={styles.unitButton}
            type="button"
            data-active={
              weatherState.unitPreference === "C" ||
              (weatherState.unitPreference === "auto" &&
                weatherState.resolvedUnit === "C")
            }
            onClick={() => onTempUnitChange("C")}
          >
            °C
          </button>
          <button
            className={styles.unitButton}
            type="button"
            data-active={
              weatherState.unitPreference === "F" ||
              (weatherState.unitPreference === "auto" &&
                weatherState.resolvedUnit === "F")
            }
            onClick={() => onTempUnitChange("F")}
          >
            °F
          </button>
        </div>
      </div>

      <div className={styles.toggleRow}>
        <span className={styles.rowLabel}>Show weather</span>
        <button
          className={styles.switch}
          type="button"
          role="switch"
          aria-checked={showWeather}
          data-checked={showWeather}
          onClick={() => onShowWeatherChange(!showWeather)}
        >
          <span className={styles.switchThumb} />
        </button>
      </div>
    </div>
  );
}

function DataSection({
  onExport,
  journal,
  onSwitchJournal,
  warning,
  onUnlockLegacy,
}: Pick<
  SettingsSidebarProps,
  "onExport" | "journal" | "onSwitchJournal" | "warning" | "onUnlockLegacy"
>) {
  const { disabled, input, message, run } = useBackup();
  const [exportStatus, setExportStatus] = useState("");
  const [unlockError, setUnlockError] = useState(false);
  return (
    <div className={styles.section}>
      <p className={styles.sectionLabel}>Data</p>
      {onSwitchJournal && (
        <>
          <p className={styles.habitEmpty}>
            {journal === "local"
              ? "Original local journal"
              : "Previously synced journal"}
            . Back up each journal separately.
          </p>
          <button
            type="button"
            className={styles.actionButton}
            disabled={disabled}
            onClick={onSwitchJournal}
          >
            {journal === "local"
              ? "Open previously synced journal"
              : "Open original local journal"}
          </button>
        </>
      )}
      {warning && (
        <p role="alert" className={styles.habitEmpty}>
          Some older encrypted data may be unavailable. Backups include only
          accessible entries.
        </p>
      )}
      {onUnlockLegacy && (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            const field = event.currentTarget.elements.namedItem("legacy");
            if (!(field instanceof HTMLInputElement)) return;
            const ok = await onUnlockLegacy(field.value);
            field.value = "";
            setUnlockError(!ok);
          }}
        >
          <input
            name="legacy"
            type="password"
            aria-label="Previous vault password"
            placeholder="Previous vault password"
            required
          />
          <button type="submit" className={styles.actionButton}>
            Unlock older entries
          </button>
          {unlockError && <p role="alert">Couldn’t unlock older entries.</p>}
        </form>
      )}
      <p className={styles.habitEmpty}>
        Notes and images live in this browser. Save an unencrypted backup
        somewhere private before clearing site data.
      </p>
      <button
        className={styles.actionButton}
        type="button"
        disabled={disabled}
        onClick={() => void run()}
      >
        <Download className={styles.actionIcon} />
        Save backup
      </button>
      <input
        ref={input}
        hidden
        type="file"
        accept=".ichinichi"
        aria-label="Backup file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void run(file);
        }}
      />
      <button
        className={styles.actionButton}
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        <Upload className={styles.actionIcon} />
        Restore backup
      </button>
      {message && (
        <p role="status" className={styles.habitEmpty}>
          {message}
        </p>
      )}
      <button
        className={styles.actionButton}
        type="button"
        disabled={disabled || exportStatus === "Exporting…"}
        onClick={async () => {
          setExportStatus("Exporting…");
          try {
            await onExport?.();
            setExportStatus("");
          } catch (error) {
            reportError("settings.export", error);
            setExportStatus("Export failed");
          }
        }}
      >
        <Download className={styles.actionIcon} />
        {exportStatus || "Export as Markdown"}
      </button>
    </div>
  );
}

function LinksSection({
  onOpenPrivacy,
  onOpenAbout,
  commitHash,
}: {
  onOpenPrivacy?: () => void;
  onOpenAbout?: () => void;
  commitHash: string;
}) {
  return (
    <div className={styles.linksSection}>
      {onOpenPrivacy ? (
        <button
          type="button"
          className={styles.linkRow}
          onClick={onOpenPrivacy}
        >
          <span className={styles.linkLeft}>
            <Shield className={styles.linkIcon} />
            Privacy Policy
          </span>
          <ChevronRight className={styles.linkChevron} />
        </button>
      ) : (
        <a
          href="https://ichinichi.app/privacy"
          target="_blank"
          rel="noopener noreferrer"
          className={styles.linkRow}
        >
          <span className={styles.linkLeft}>
            <Shield className={styles.linkIcon} />
            Privacy Policy
          </span>
          <ChevronRight className={styles.linkChevron} />
        </a>
      )}
      {onOpenAbout ? (
        <button type="button" className={styles.linkRow} onClick={onOpenAbout}>
          <span className={styles.linkLeft}>
            <Info className={styles.linkIcon} />
            About
          </span>
          <ChevronRight className={styles.linkChevron} />
        </button>
      ) : (
        <a
          href="https://ichinichi.app/about"
          target="_blank"
          rel="noopener noreferrer"
          className={styles.linkRow}
        >
          <span className={styles.linkLeft}>
            <Info className={styles.linkIcon} />
            About
          </span>
          <ChevronRight className={styles.linkChevron} />
        </a>
      )}
      <a
        href={`https://github.com/katspaugh/ichinichi/commit/${commitHash}`}
        target="_blank"
        rel="noopener noreferrer"
        className={styles.linkRow}
      >
        <span className={styles.linkLeft}>
          <GitBranch className={styles.linkIcon} />
          Version
        </span>
        <span className={styles.linkRight}>
          <span className={styles.hash}>{commitHash}</span>
          <ExternalLink className={styles.externalIcon} />
        </span>
      </a>
    </div>
  );
}

export function SettingsSidebar({
  open,
  focusBackup,
  onOpenChange,
  journal,
  onSwitchJournal,
  warning,
  onUnlockLegacy,
  commitHash,
  onOpenAbout,
  onOpenPrivacy,
  onWeekStartChange,
  onExport,
  onSelectTag,
  isDebug,
  onDebugChange,
}: SettingsSidebarProps) {
  const { theme, setTheme } = useTheme();
  const weather = useWeatherContext();
  const { state: weatherState } = weather;
  const [weekStart, setWeekStart] = useState(
    () => getWeekdayOptions()[0]?.dayIndex ?? 0,
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const backupSection = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusBackup && onExport) {
      backupSection.current?.focus();
      backupSection.current?.scrollIntoView({ block: "start" });
    }
  }, [focusBackup, onExport]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onOpenChange(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onOpenChange]);

  const handleThemeChange = useCallback(
    (newTheme: ThemePreference) => {
      setTheme(newTheme);
    },
    [setTheme],
  );

  const handleShowWeatherChange = useCallback(
    (checked: boolean) => {
      weather.setShowWeather(checked);
    },
    [weather],
  );

  const handleTempUnitChange = useCallback(
    (unit: "auto" | "C" | "F") => {
      weather.setUnitPreference(unit);
    },
    [weather],
  );

  const handleWeekStartChange = useCallback(
    (dayIndex: number) => {
      setWeekStartPreference(dayIndex);
      setWeekStart(dayIndex);
      onWeekStartChange?.();
    },
    [onWeekStartChange],
  );

  const handleRefreshLocation = useCallback(async () => {
    const start = performance.now();
    setIsRefreshing(true);
    await weather.refreshLocation();
    const elapsed = performance.now() - start;
    if (elapsed < 300) {
      await new Promise((resolve) => setTimeout(resolve, 300 - elapsed));
    }
    setIsRefreshing(false);
  }, [weather]);

  return (
    <div className={styles.root} data-open={open ? "true" : "false"}>
      {open && (
        <button
          className={styles.overlay}
          type="button"
          aria-label="Close settings"
          onClick={() => onOpenChange(false)}
        />
      )}
      <aside
        className={styles.panel}
        data-open={open ? "true" : "false"}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        aria-hidden={!open}
      >
        <SettingsHeader onClose={() => onOpenChange(false)} />

        <div className={styles.body}>
          <AppearanceSection theme={theme} onThemeChange={handleThemeChange} />

          <div className={styles.separator} />

          <CalendarSection
            weekStart={weekStart}
            onWeekStartChange={handleWeekStartChange}
          />

          <div className={styles.separator} />

          <AutoTagsSection onSelectTag={onSelectTag} />

          <div className={styles.separator} />

          <WeatherSection
            weatherState={weatherState}
            isRefreshing={isRefreshing}
            onRefreshLocation={handleRefreshLocation}
            onTempUnitChange={handleTempUnitChange}
            onShowWeatherChange={handleShowWeatherChange}
          />

          {onExport && (
            <div
              ref={backupSection}
              tabIndex={-1}
              role="group"
              aria-label="Journal backups"
            >
              <div className={styles.separator} />
              <DataSection
                {...{
                  onExport,
                  journal,
                  onSwitchJournal,
                  warning,
                  onUnlockLegacy,
                }}
              />
            </div>
          )}

          {onDebugChange && (
            <>
              <div className={styles.separator} />
              <div className={styles.section}>
                <p className={styles.sectionLabel}>Developer</p>
                <div className={styles.toggleRow}>
                  <span
                    className={styles.rowLabel}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    <Bug className={styles.actionIcon} />
                    Debug mode
                  </span>
                  <button
                    className={styles.switch}
                    type="button"
                    role="switch"
                    aria-checked={isDebug}
                    data-checked={isDebug}
                    onClick={() => onDebugChange(!isDebug)}
                  >
                    <span className={styles.switchThumb} />
                  </button>
                </div>
              </div>
            </>
          )}

          <div className={styles.separator} />

          <LinksSection
            onOpenPrivacy={onOpenPrivacy}
            onOpenAbout={onOpenAbout}
            commitHash={commitHash}
          />
        </div>
      </aside>
    </div>
  );
}
