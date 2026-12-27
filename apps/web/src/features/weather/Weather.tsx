import { LocateFixed, MapPin } from "lucide-react";
import { useActor, useService } from "../../platform/runtime";
import type { DayExtraProps } from "../../ui/feature";
import { labelFor, placeLabel, shownUnit, weatherOn } from "./machine";
import { DailyWeather } from "./service";
import styles from "./Weather.module.css";

/** Beside the date of a day. */
export function WeatherLabel({ day, note }: DayExtraProps) {
  const [state] = useActor(useService(DailyWeather));
  const weather = weatherOn(state, day, note);
  return weather && <span className={styles.weatherLabel}>{labelFor(weather)}</span>;
}

export function WeatherSettings() {
  const [state, send] = useActor(useService(DailyWeather));
  const { isOn, locating } = state;
  const isLocating = locating === "Asking" || locating === "Naming";
  const unit = shownUnit(state);
  return (
    <div className={styles.section}>
      <p className={styles.sectionLabel}>Weather</p>
      <div className={styles.locationRow}>
        <div className={styles.locationField}>
          <MapPin className={styles.locationIcon} />
          <span className={styles.locationText} aria-busy={isLocating}>
            {isLocating ? "Updating location…" : placeLabel(state)}
          </span>
        </div>
        <button
          className={styles.iconButton}
          type="button"
          onClick={() => send({ _tag: "PlaceAsked" })}
          disabled={!isOn || isLocating}
          aria-label="Use current location"
          title="Use current location, rounded to about 10 km"
        >
          <LocateFixed className={styles.refreshIcon} />
        </button>
      </div>
      {locating === "Refused" && (
        <p className={styles.hint} role="status">
          Your browser did not share your location.
        </p>
      )}
      <div className={styles.toggleRow}>
        <span className={styles.rowLabel}>Temperature unit</span>
        <div className={styles.unitToggle}>
          {(["C", "F"] as const).map((one) => (
            <button
              key={one}
              className={styles.unitButton}
              type="button"
              data-active={unit === one}
              aria-pressed={unit === one}
              onClick={() => send({ _tag: "UnitChosen", unit: one })}
            >
              °{one}
            </button>
          ))}
        </div>
      </div>
      <div className={styles.toggleRow}>
        <span className={styles.rowLabel}>Show weather</span>
        <button
          className={styles.switch}
          type="button"
          role="switch"
          aria-label="Show weather"
          aria-checked={isOn}
          data-checked={isOn}
          onClick={() => send({ _tag: "Switched", isOn: !isOn })}
        >
          <span className={styles.switchThumb} />
        </button>
      </div>
    </div>
  );
}
