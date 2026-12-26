import type { NoteRepository } from "../noteRepository";
import type { Note, SavedWeather } from "../../types";
import type { RepositoryError } from "../../domain/errors";
import type { Result } from "../../domain/result";
import type { AppDatabase } from "./database";
import { ok, err } from "../../domain/result";
import { reportError } from "../../utils/errorReporter";
import { extractSectionTypes } from "../../utils/sectionTypes";

function isSameWeather(
  a: SavedWeather | null | undefined,
  b: SavedWeather | null | undefined,
): boolean {
  if (!a || !b) return !a && !b;
  return (
    a.icon === b.icon &&
    a.temperatureHigh === b.temperatureHigh &&
    a.temperatureLow === b.temperatureLow &&
    a.unit === b.unit &&
    a.city === b.city
  );
}

export class RxDBNoteRepository implements NoteRepository {
  readonly db: AppDatabase;
  constructor(db: AppDatabase) {
    this.db = db;
  }

  async get(date: string): Promise<Result<Note | null, RepositoryError>> {
    try {
      const doc = await this.db.notes.findOne(date).exec();
      if (!doc || doc.isDeleted) return ok(null);
      return ok(this.toNote(doc));
    } catch (error) {
      reportError("rxNoteRepository.get", error);
      return err({ type: "IO", message: String(error) });
    }
  }

  async save(
    date: string,
    content: string,
    weather?: SavedWeather | null,
  ): Promise<Result<void, RepositoryError>> {
    try {
      const fields = {
        content,
        sectionTypes: extractSectionTypes(content),
        updatedAt: new Date().toISOString(),
        isDeleted: false,
        ...(weather !== undefined && { weather }),
      };
      const doc = await this.db.notes.findOne(date).exec();
      if (doc) {
        await doc.incrementalPatch(fields);
      } else {
        await this.db.notes.upsert({ date, weather: null, ...fields });
      }
      return ok(undefined);
    } catch (error) {
      reportError("rxNoteRepository.save", error);
      return err({ type: "IO", message: String(error) });
    }
  }

  async saveWeather(
    date: string,
    weather: SavedWeather | null,
  ): Promise<Result<void, RepositoryError>> {
    try {
      const doc = await this.db.notes.findOne(date).exec();
      if (doc && !isSameWeather(doc.weather, weather)) {
        await doc.incrementalPatch({ weather, updatedAt: new Date().toISOString() });
      }
      // If no doc exists yet, skip — weather will be included in the next content save
      return ok(undefined);
    } catch (error) {
      reportError("rxNoteRepository.saveWeather", error);
      return err({ type: "IO", message: String(error) });
    }
  }

  async delete(date: string): Promise<Result<void, RepositoryError>> {
    try {
      const doc = await this.db.notes.findOne(date).exec();
      if (!doc) return ok(undefined);
      await doc.patch({ isDeleted: true });
      return ok(undefined);
    } catch (error) {
      reportError("rxNoteRepository.delete", error);
      return err({ type: "IO", message: String(error) });
    }
  }

  async getAllDates(): Promise<Result<string[], RepositoryError>> {
    try {
      const docs = await this.db.notes
        .find({ selector: { isDeleted: { $eq: false } } })
        .exec();
      return ok(docs.map((d) => d.date));
    } catch (error) {
      reportError("rxNoteRepository.getAllDates", error);
      return err({ type: "IO", message: String(error) });
    }
  }

  async getAllDatesForYear(year: number): Promise<Result<string[], RepositoryError>> {
    try {
      const docs = await this.db.notes
        .find({ selector: { isDeleted: { $eq: false } } })
        .exec();
      const yearSuffix = `-${year}`;
      const dates = docs
        .map((d) => d.date)
        .filter((date) => date.endsWith(yearSuffix));
      return ok(dates);
    } catch (error) {
      reportError("rxNoteRepository.getAllDatesForYear", error);
      return err({ type: "IO", message: String(error) });
    }
  }

  async getIncludingDeleted(date: string): Promise<Result<Note | null, RepositoryError>> {
    try {
      const doc = await this.db.notes.findOne(date).exec();
      if (!doc) return ok(null);
      return ok(this.toNote(doc));
    } catch (error) {
      reportError("rxNoteRepository.getIncludingDeleted", error);
      return err({ type: "IO", message: String(error) });
    }
  }

  async restoreNote(date: string): Promise<Result<void, RepositoryError>> {
    try {
      const doc = await this.db.notes.findOne(date).exec();
      if (!doc) return ok(undefined);
      await doc.patch({ isDeleted: false });
      return ok(undefined);
    } catch (error) {
      reportError("rxNoteRepository.restoreNote", error);
      return err({ type: "IO", message: String(error) });
    }
  }

  private toNote(doc: { date: string; content: string; updatedAt: string; weather?: SavedWeather | null }): Note {
    return {
      date: doc.date,
      content: doc.content,
      updatedAt: doc.updatedAt,
      weather: doc.weather ?? undefined,
    };
  }
}
