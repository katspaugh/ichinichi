import { Github } from "lucide-react";
import { useActor, useService } from "../../platform/runtime";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Preview } from "../intro";
import type { Page } from "./machine";
import styles from "./PageDialog.module.css";
import { Pages } from "./service";

const texts: Record<Page, { title: string; subtitle: string; points: ReadonlyArray<string> }> = {
  Privacy: {
    title: "Privacy Policy",
    subtitle: "Ichinichi encrypts your notes on this device before it stores them.",
    points: [
      "No tracking, ads, or analytics.",
      "Your notes stay on this device unless you turn on sync.",
      "With sync on, notes, their dates and photos are encrypted before upload. The server " +
        "still sees your email address, how many there are, roughly how large, and when they sync.",
      "For the weather, Open-Meteo gets the position of your time zone's main city. If you " +
        "choose to use your location, Open-Meteo and OpenStreetMap get it rounded to about 10 km.",
    ],
  },
  About: {
    title: "About Ichinichi",
    subtitle: "A calm place for one note per day. No account required to start.",
    points: [
      "Your notes are encrypted on this device before storage.",
      "Sync is optional. Notes are encrypted before they are uploaded.",
    ],
  },
};

export function PageDialog() {
  const [{ page }, send] = useActor(useService(Pages));
  if (!page) return null;
  const { title, subtitle, points } = texts[page];
  const close = () => send({ _tag: "Closed" });
  return (
    <Dialog label={title} onClose={close}>
      <div className={styles.content}>
        <h2 className={styles.title}>{title}</h2>
        <p className={styles.subtitle}>{subtitle}</p>
        {page === "About" && (
          <div className={styles.preview}>
            <Preview />
          </div>
        )}
        <ul className={styles.list}>
          {points.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
        {page === "About" && (
          <a
            className={styles.builder}
            href="https://github.com/katspaugh/ichinichi"
            target="_blank"
            rel="noopener noreferrer"
          >
            <Github className={styles.builderIcon} />
            <span>Built by katspaugh</span>
          </a>
        )}
        <Button className={styles.closeButton} variant="primary" onClick={close}>
          Close
        </Button>
      </div>
    </Dialog>
  );
}
