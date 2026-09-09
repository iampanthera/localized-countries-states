// Independent cross-check of subdivision names against CLDR.
//
// WHY THIS EXISTS
//
// Every subdivision bug this library has shipped was the same kind: a name sitting on the wrong
// ISO code. Guatemala's GT-01 labelled "Santa Rosa Department", all 31 Iranian provinces shifted
// by one, Azerbaijan's Balakan and Beylagan swapped, ES-VC's name landing on the province ES-V.
// None was a bad *name* — each was a bad *binding* between a name and a code.
//
// That happens because our name source (esosedi) is not keyed by ISO code, so the generator has
// to infer the binding by matching names. Inference is lossy, and until now the only thing
// catching a wrong inference was a person opening a dropdown in production.
//
// CLDR is keyed by ISO 3166-2 code and maintained independently of esosedi. It is NOT more
// correct — every disagreement we have verified against the standard went our way (see the
// table below) — but as a second opinion it is very good at one specific question: "is this name
// bound to the code it belongs to?" If our name for GT-01 is the name CLDR files under GT-06,
// exactly one of us is wrong and a human should look.
//
// So this is not a correctness oracle. It is a tripwire for a known failure mode, and its value
// is that new disagreements fail the build instead of reaching QA.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getAllCountries, getStatesOfCountry } from "../../src/index.js";
import { normalize } from "../../scripts/lib/text.mjs";

type CldrEntry = { name: string; deprecated?: boolean };

const CLDR = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../scripts/vendor/cldr-subdivisions-en.json", import.meta.url)),
    "utf-8",
  ),
) as Record<string, CldrEntry>;

/**
 * Adjudicated disagreements: cases where our name is filed by CLDR under a different code.
 *
 * Every entry here has been checked against the ISO 3166-2 standard, and in every case so far the
 * standard agreed with us. Keep the reason — it is what stops the next person "fixing" us to
 * match CLDR.
 */
const ADJUDICATED: Record<string, string> = {
  // Iran: CLDR carries the same off-by-one shift esosedi had. ISO 3166-2:IR confirms IR-07 is
  // Fārs, IR-23 Tehrān, IR-30 Alborz, IR-18 Būshehr, IR-10 Eşfahān, IR-16 Īlām — all ours.
  ...Object.fromEntries(
    ["01","02","03","05","06","07","08","09","10","11","12","13","14","15","16","17","18","19","20","21","22","23","24","25","26"]
      .map((n) => [`IR-${n}`, "ISO 3166-2:IR confirms our binding; CLDR's Iran list is shifted"]),
  ),
  // ISO 3166-2:KH: KH-3 is Kâmpóng Cham, KH-6 is Kâmpóng Thum. CLDR has them swapped.
  "KH-3": "ISO 3166-2:KH confirms KH-3 is Kampong Cham",
  "KH-6": "ISO 3166-2:KH confirms KH-6 is Kampong Thom",
};

/**
 * Codes CLDR flags as deprecated that the standard still lists.
 *
 * CLDR's marker is not always current: North Macedonia's Skopje municipalities were subsumed in
 * 2015 (their old MK-01/09/77/… codes withdrawn) and then reinstated in the 2020-03-02 amendment
 * under new MK-8xx codes. CLDR appears to carry the 2015 withdrawal forward onto the new codes.
 */
const STILL_CURRENT: Record<string, string> = Object.fromEntries(
  ["801", "803", "804", "805", "808", "809", "811", "814", "815", "817"].map((n) => [
    `MK-${n}`,
    "reinstated by ISO amendment 2020-03-02 as a separate municipality",
  ]),
);

/**
 * Codes CLDR has no entry for, where the omission is understood and correct.
 *
 * All of these are overseas territories that CLDR lists as countries rather than as subdivisions
 * of their metropolitan state. They are valid ISO 3166-2 subdivisions and must keep shipping —
 * Puerto Rico especially, which is a live market.
 */
const OMISSION_UNDERSTOOD: Record<string, string> = Object.fromEntries(
  [
    "FI-01", "FR-CP", "FR-NC", "FR-PF", "FR-BL", "FR-MF", "FR-PM", "FR-TF", "FR-WF",
    "NL-AW", "NL-CW", "NL-SX", "SH-TA",
    "US-AS", "US-GU", "US-MP", "US-PR", "US-UM", "US-VI",
  ].map((c) => [c, "overseas territory; CLDR models it as a country, not a subdivision"]),
);

const countries = getAllCountries("en").map((c) => c.code);

describe("cross-check against CLDR", () => {
  it("no subdivision carries a name CLDR files under a different code", () => {
    const violations: string[] = [];

    for (const cc of countries) {
      const rows = getStatesOfCountry(cc, "en");
      if (!rows.length) continue;

      const cldrByCode = new Map<string, string>();
      for (const row of rows) {
        const entry = CLDR[row.code];
        if (entry) cldrByCode.set(row.code, normalize(entry.name));
      }

      for (const row of rows) {
        const own = cldrByCode.get(row.code);
        const mine = normalize(row.name);
        if (!own || own === mine) continue;

        for (const [otherCode, otherName] of cldrByCode) {
          if (otherCode === row.code || otherName !== mine) continue;
          if (!ADJUDICATED[row.code]) {
            violations.push(
              `${row.code} shows "${row.name}", which CLDR files under ${otherCode}. ` +
                `Check ISO 3166-2:${cc}, then either fix the binding or add ${row.code} to ADJUDICATED with the reason.`,
            );
          }
          break;
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("does not emit a subdivision CLDR marks as deprecated", () => {
    const violations: string[] = [];
    for (const cc of countries) {
      for (const row of getStatesOfCountry(cc, "en")) {
        if (CLDR[row.code]?.deprecated && !STILL_CURRENT[row.code]) {
          violations.push(
            `${row.code} "${row.name}" — CLDR marks this deprecated. Check ISO 3166-2:${cc}: ` +
              `either exclude it, or add it to STILL_CURRENT with the amendment that reinstated it.`,
          );
        }
      }
    }
    expect(violations).toEqual([]);
  });

  /**
   * CLDR omitting a code is a weaker signal than its deprecation marker, but it is not noise:
   * every code Luxembourg lost in 2015 is missing from CLDR, and we shipped all three anyway
   * because nobody worked this list. What remains is the legitimate reason for an omission —
   * territories CLDR models as countries in their own right.
   */
  it("emits nothing CLDR omits, unless we know why it is omitted", () => {
    const violations: string[] = [];
    for (const cc of countries) {
      for (const row of getStatesOfCountry(cc, "en")) {
        if (!CLDR[row.code] && !OMISSION_UNDERSTOOD[row.code]) {
          violations.push(
            `${row.code} "${row.name}" — CLDR has no such subdivision. Check ISO 3166-2:${cc}: ` +
              `if it was withdrawn, exclude it; if CLDR treats it as a country, record that here.`,
          );
        }
      }
    }
    expect(violations).toEqual([]);
  });

  /**
   * The entry point for the worst bugs this library has shipped.
   *
   * Both Denmark and Luxembourg reached production the same way: a subdivision was abolished, the
   * duplicate-name detector correctly objected, and a curated override silenced it. `LU-L` →
   * "Luxembourg District" made an entity that ceased to exist in 2015 look deliberate for years.
   *
   * An override that quiets a detector is only legitimate when the thing it names still exists.
   * This asserts that: every curated name must be for a subdivision the standard still lists.
   */
  it("every curated override names a subdivision that still exists", () => {
    const overrideSource = readFileSync(
      fileURLToPath(new URL("../../scripts/build-data.mjs", import.meta.url)),
      "utf-8",
    );
    const block = /const BASE_NAME_OVERRIDES = \{([\s\S]*?)\n\};/.exec(overrideSource);
    expect(block).not.toBeNull();

    const codes = [...(block?.[1] ?? "").matchAll(/"([A-Z]{2}-[A-Za-z0-9]+)":/g)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(0);

    const violations = codes
      .filter((code) => !CLDR[code] && !OMISSION_UNDERSTOOD[code])
      .map(
        (code) =>
          `${code} is overridden but CLDR has no such subdivision — if it was withdrawn, the ` +
          `override is hiding a dead entity and both should go.`,
      );

    expect(violations).toEqual([]);
  });

  it("every adjudicated entry still disagrees, so the list cannot rot", () => {
    // If upstream fixes a disagreement, the entry here becomes dead weight and should be deleted.
    const stale: string[] = [];
    for (const code of Object.keys(ADJUDICATED)) {
      const cc = code.slice(0, 2);
      const row = getStatesOfCountry(cc, "en").find((s) => s.code === code);
      if (!row) {
        stale.push(`${code}: no longer emitted`);
        continue;
      }
      const entry = CLDR[code];
      if (entry && normalize(entry.name) === normalize(row.name)) {
        stale.push(`${code}: CLDR now agrees, remove it`);
      }
    }
    expect(stale).toEqual([]);
  });
});
