// Finnish name days, for the line under the paper's date.
// The table is the University of Helsinki almanac office's (Almanakkatoimisto) list of Finnish names. It is under catalogue
// protection, so it isn't in the repo: the owner keeps it as a JSON file in the data dir, {"MM-DD": ["name", …]}.
import { readFileSync } from "node:fs";

/** The names whose day is `date` (YYYY-MM-DD) in the table at `file`; none when the file or the date is missing. */
export function nameDays(file: string, date: string): string[] {
  try {
    const names: unknown = JSON.parse(readFileSync(file, "utf8"))[date.slice(5)];
    return Array.isArray(names) ? names.filter((name) => typeof name === "string") : [];
  } catch {
    return [];
  }
}
