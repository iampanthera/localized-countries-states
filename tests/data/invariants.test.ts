// Data-quality invariants, checked across every country in the bundle.
//
// An address dropdown has to satisfy things the ISO standard itself does not guarantee:
// no two options may read as the same place, no option may contain another, no option may
// name a unit that no longer exists, and every option must carry the name that actually
// belongs to its code.
//
// Each test collects ALL violations and asserts an empty list, so a single run reports every
// offending country instead of stopping at the first one.

import { getAllCountries, getStatesOfCountry } from "../../src/index.js";
import {
  EXCLUDED,
  KEEP_PARENT,
  NAME_SHARING_OK,
  OMITTED_CODES,
  fold,
  hasTypeQualifier,
  isoNameMap,
  isoRowsFor,
} from "./shared.js";

const COUNTRIES = getAllCountries("en").map((c) => c.code);

/** Every country that has any subdivisions, with its rows and the ISO oracle alongside. */
const withStates = COUNTRIES.map((cc) => ({
  cc,
  rows: getStatesOfCountry(cc, "en"),
  iso: isoNameMap(cc),
})).filter((c) => c.rows.length > 0);

describe("subdivision data quality", () => {
  it("no two subdivisions in a country share a display name", () => {
    const violations: string[] = [];
    for (const { cc, rows } of withStates) {
      const seen = new Map<string, string>();
      for (const row of rows) {
        const key = fold(row.name);
        const first = seen.get(key);
        if (first) violations.push(`${cc}: ${first} and ${row.code} both show "${row.name}"`);
        else seen.set(key, row.code);
      }
    }
    expect(violations).toEqual([]);
  });

  it("no subdivision carries a name that belongs to a different code", () => {
    const violations: string[] = [];
    for (const { cc, rows, iso } of withStates) {
      for (const row of rows) {
        if (NAME_SHARING_OK[row.code]) continue;
        const key = fold(row.name);
        if (key.length < 4) continue;

        const own = iso.get(row.code);
        if (own && fold(own) === key) continue; // matches its own ISO name

        for (const [otherCode, otherName] of iso) {
          if (otherCode === row.code) continue;
          if (fold(otherName) === key) {
            violations.push(
              `${cc}: ${row.code} shows "${row.name}", which is ${otherCode}'s name ` +
                `(${row.code} should be "${own ?? "?"}")`,
            );
            break;
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("every ISO subdivision code appears exactly once, except those we omit on purpose", () => {
    const violations: string[] = [];
    for (const { cc, rows } of withStates) {
      const emitted = new Set(rows.map((r) => r.code));
      if (emitted.size !== rows.length) violations.push(`${cc}: duplicate codes emitted`);

      // Codes surviving exclusion; a parent of one of these is dropped as a grouping,
      // which the leaf invariant below owns.
      const surviving = isoRowsFor(cc).filter((r) => !EXCLUDED[r.code] && !OMITTED_CODES[r.code]);
      const survivingCodes = new Set(surviving.map((r) => r.code));
      const groupings = new Set(
        surviving.filter((r) => survivingCodes.has(r.parent)).map((r) => r.parent),
      );

      for (const isoRow of surviving) {
        if (emitted.has(isoRow.code)) continue;
        if (groupings.has(isoRow.code) && !KEEP_PARENT[isoRow.code]) continue;
        violations.push(`${cc}: ${isoRow.code} (${isoRow.name}) is missing`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("same-named siblings are told apart by an administrative type word", () => {
    const violations: string[] = [];
    for (const { cc, rows, iso } of withStates) {
      const byCanonical = new Map<string, typeof rows>();
      for (const row of rows) {
        const canonical = iso.get(row.code);
        if (!canonical) continue;
        const group = byCanonical.get(canonical) ?? [];
        group.push(row);
        byCanonical.set(canonical, group);
      }
      for (const [canonical, group] of byCanonical) {
        if (group.length < 2) continue;
        if (group.some((r) => hasTypeQualifier(r.name))) continue;
        violations.push(
          `${cc}: ${canonical} -> ${group.map((r) => `${r.code} "${r.name}"`).join(" / ")}`,
        );
      }
    }
    expect(violations).toEqual([]);
  });

  it("no subdivision is listed alongside the subdivisions it contains", () => {
    const violations: string[] = [];
    for (const { cc, rows } of withStates) {
      const emitted = new Set(rows.map((r) => r.code));
      const parents = new Set(
        isoRowsFor(cc)
          .filter((r) => emitted.has(r.code) && emitted.has(r.parent))
          .map((r) => r.parent),
      );
      for (const parent of parents) {
        if (KEEP_PARENT[parent]) continue;
        const name = rows.find((r) => r.code === parent)?.name ?? parent;
        violations.push(`${cc}: ${parent} ("${name}") contains other rows in the same list`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("no withdrawn or grouping-level subdivision is emitted", () => {
    const violations: string[] = [];
    for (const { cc, rows } of withStates) {
      for (const row of rows) {
        const excluded = EXCLUDED[row.code];
        if (excluded) {
          violations.push(`${cc}: ${row.code} "${row.name}" — ${excluded.reason}, ${excluded.note}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
