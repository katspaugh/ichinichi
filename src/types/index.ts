export interface SavedWeather {
  icon: string;
  temperatureHigh: number;
  temperatureLow: number;
  unit: "C" | "F";
  city: string;
}

export interface Note {
  date: string; // "DD-MM-YYYY"
  content: string;
  sectionTypes?: string[];
  updatedAt: string; // ISO timestamp
  weather?: SavedWeather | null;
}

export interface NoteImage {
  id: string; // UUID for the image
  noteDate: string; // DD-MM-YYYY format
  type: "background" | "inline"; // Where the image is used
  filename: string; // Original filename
  mimeType: string; // image/jpeg, image/png, etc.
  width: number; // Original dimensions for layout
  height: number;
  size: number; // File size in bytes
  createdAt: string; // ISO timestamp
}

export const ViewType = {
  Day: "day",
  Calendar: "calendar",
} as const;

export type ViewType = (typeof ViewType)[keyof typeof ViewType];

export interface UrlState {
  view: ViewType;
  date: string | null;
  year: number;
}

export const DayCellState = {
  Empty: "empty",
  Past: "past",
  Today: "today",
  Future: "future",
} as const;

export type DayCellState = (typeof DayCellState)[keyof typeof DayCellState];
