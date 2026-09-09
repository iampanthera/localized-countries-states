// Helpers shared by the data-quality suites.
//
// These tests treat ISO 3166-2 (via the `iso-3166` dev dependency) as the oracle for which
// subdivisions exist, what they are canonically called, and how they nest. The generated
// bundle is checked against it.

import { iso31662 } from "iso-3166";

export type IsoRow = { code: string; name: string; parent: string };

/** Every ISO 3166-2 row belonging to a country, e.g. "ES" -> ES-AN, ES-A, … */
export function isoRowsFor(cc: string): IsoRow[] {
  return (iso31662 as IsoRow[]).filter((r) => r.code.startsWith(`${cc}-`));
}

/** code -> canonical ISO name, for one country. */
export function isoNameMap(cc: string): Map<string, string> {
  return new Map(isoRowsFor(cc).map((r) => [r.code, r.name]));
}

/**
 * Fold a display name for comparison: strip diacritics, case and punctuation.
 * "Labé" and "Labe" fold to the same key; that is the point.
 */
export function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Administrative type words. A pair of same-named siblings is only distinguishable in a
 * dropdown when at least one of them carries one of these.
 */
const TYPE_WORD =
  /\b(district|division|region|county|city|province|municipality|prefecture|republic|islands?|territory|governorate|oblast|department|vald|linn|oblysy|kraj|novads|apskritis)\b/i;

export function hasTypeQualifier(name: string): boolean {
  return TYPE_WORD.test(name);
}

/**
 * Subdivisions that must never appear in a list, with the reason recorded.
 *
 * Two kinds live here:
 *   - historic  — the unit was abolished and ISO withdrew the code, but our upstream
 *                 dataset still ships it with no "withdrawn" flag to detect it by.
 *   - grouping  — the unit contains other rows in the same list. Normally caught
 *                 automatically via the ISO `parent` field; these are the cases where
 *                 our dataset does not record the parent link, so they need naming.
 */
export const EXCLUDED: Record<string, { reason: "historic" | "grouping"; note: string }> = {
  // Denmark: the counties (amter) abolished by the 2007 municipal reform, plus the two
  // special municipalities merged at the same time. ISO 3166-2:DK is now only DK-81..DK-85.
  ...Object.fromEntries(
    [
      "DK-015", "DK-020", "DK-025", "DK-030", "DK-035", "DK-040", "DK-042", "DK-050",
      "DK-055", "DK-060", "DK-065", "DK-070", "DK-076", "DK-080", "DK-101", "DK-147",
    ].map((c) => [c, { reason: "historic" as const, note: "abolished in the 2007 Danish reform" }]),
  ),

  // Territories holding both an ISO 3166-1 country code and an ISO 3166-2 subdivision code.
  // Kept only as countries so one place cannot be recorded two ways.
  ...Object.fromEntries(
    [
      "NL-AW", "NL-CW", "NL-SX", "NL-BQ1", "NL-BQ2", "NL-BQ3",
      "US-AS", "US-GU", "US-MP", "US-PR", "US-UM", "US-VI",
      "FR-NC", "FR-PF", "FR-BL", "FR-MF", "FR-PM", "FR-TF", "FR-WF",
      "CN-HK", "CN-MO", "CN-TW",
    ].map((c) => [
      c,
      { reason: "grouping" as const, note: "has its own ISO 3166-1 country code; listed there" },
    ]),
  ),

  // A city and the district around it hold separate ISO codes and the same name, so the list
  // offered the same place twice. Only the surrounding unit is kept, under the plain name.
  ...Object.fromEntries(
    [
      "AZ-LA", "AZ-SA", "AZ-YE",
      "EE-205", "EE-663", "EE-714", "EE-793", "EE-897", "EE-919",
      "HU-VM", "KZ-75", "LA-VT", "MZ-MPM", "TW-CYI", "TW-HSZ", "UZ-TK",
    ].map((c) => [
      c,
      { reason: "grouping" as const, note: "city; the surrounding unit is offered instead" },
    ]),
  ),

  // Deleted by ISO amendment 2019-11-22. Neither iso-3166 nor CLDR has applied it, so both
  // still list these and agree with each other while both being wrong.
  "PK-TA": { reason: "historic", note: "merged into Khyber Pakhtunkhwa (2018); deleted 2019-11-22" },
  "GH-BA": { reason: "historic", note: "split into Ahafo/Bono/Bono East (2018); deleted 2019-11-22" },

  // Luxembourg: the three districts abolished in 2015. ISO 3166-2:LU is now 12 cantons, and each
  // district duplicated the canton of the same name.
  "LU-D": { reason: "historic", note: "district abolished in 2015; LU-DI is the canton" },
  "LU-G": { reason: "historic", note: "district abolished in 2015; LU-GR is the canton" },
  "LU-L": { reason: "historic", note: "district abolished in 2015; LU-LU is the canton" },

  // Equatorial Guinea: ISO defines two regions above the provinces, but our dataset records
  // every GQ row with parent "GQ", so the nesting is invisible to the automatic rule.
  "GQ-C": { reason: "grouping", note: "Región Continental contains the mainland provinces" },
  "GQ-I": { reason: "grouping", note: "Región Insular contains the island provinces" },

  // Indonesia: the seven geographical units sit above the provinces; same missing-parent
  // problem as Equatorial Guinea.
  "ID-JW": { reason: "grouping", note: "Jawa: geographical unit" },
  "ID-KA": { reason: "grouping", note: "Kalimantan: geographical unit" },
  "ID-ML": { reason: "grouping", note: "Maluku: geographical unit" },
  "ID-NU": { reason: "grouping", note: "Nusa Tenggara: geographical unit" },
  "ID-PP": { reason: "grouping", note: "Papua: geographical unit" },
  "ID-SL": { reason: "grouping", note: "Sulawesi: geographical unit" },
  "ID-SM": { reason: "grouping", note: "Sumatera: geographical unit" },
};

/**
 * Parent rows that are deliberately KEPT even though they contain other rows.
 * Leaf-purity is not always the right answer.
 */
export const KEEP_PARENT: Record<string, string> = {};

/**
 * Codes whose display name legitimately equals another code's ISO canonical name, because
 * the two are a city/enclosing-region pair we disambiguate with a suffix instead.
 */
export const NAME_SHARING_OK: Record<string, string> = {
  "AR-C": "Buenos Aires city; AR-B is the province and is suffixed",
  "BG-22": "Sofia capital; BG-23 is the province and is suffixed",
};

/** ISO codes we intentionally do not emit at all. */
export const OMITTED_CODES: Record<string, string> = {
  "ES-PM": "deprecated alias of ES-IB (Baleares)",
  "ES-RI": "deprecated alias of the La Rioja community",
  "ES-S": "deprecated alias of the Cantabria community",
};
