// Build localized country/state datasets.
//
// Sources:
//   - iso-3166 (npm)            -> authoritative, CURRENT ISO 3166-1 / 3166-2 codes
//   - scripts/vendor/i18n/*.json -> localized names (esosedi/3166, MIT). 12 real langs.
//
// Strategy: iso-3166 is the source of truth for the SUBDIVISION SET and CODES: the current
// ISO 3166-2 set, emitted with full codes (e.g. ES-A). esosedi supplies localized NAME strings
// only, reconciled onto those official codes by:
//   1. direct code match (only when the names corroborate it), 2. multilingual normalized-name
//   match, 3. fuzzy (Levenshtein) match.
// The output is the LEAF level, because the consumer is an address form: a subdivision that
// another subdivision names as its `parent` is a grouping, and listing it beside the places it
// contains reads as a duplicate. Withdrawn units are excluded too — see
// EXCLUDED_SUBDIVISION_CODES, which also covers the groupings iso-3166 fails to mark as parents.
// Subdivisions esosedi doesn't cover fall back to their base name in non-English locales;
// esosedi regions that map to no official code are skipped and logged in
// reconciliation-report.json.
//
// Pure logic lives in scripts/lib/ (unit-tested); this file holds the curated
// configuration tables, data loading, the main loop, and output writing.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { iso31661, iso31662 } from "iso-3166";
import { isValidLocalizedName } from "./lib/validate.mjs";
import { regionNamesAllLangs, resolveOfficialCode, stripCountryTail } from "./lib/reconcile.mjs";
import { stripAdminSuffixes } from "./lib/suffix.mjs";
import { stripLocalizedAdminTypes } from "./lib/localized-strip.mjs";
import {
  resolveBaseNameCollisions,
  resolveLocalizedCollisions,
  collectDuplicateEffectiveNames,
} from "./lib/collisions.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const I18N_DIR = path.join(__dirname, "vendor", "i18n");
const DATA_DIR = path.join(ROOT, "data");

// 12 real translation langs. `en` is the base (English), rest are localized overlays.
const LANGS = ["en", "ru", "de", "fr", "es", "zh", "hi", "pt", "ja", "ar", "it", "he"];
const LOCALIZED_LANGS = LANGS.filter((l) => l !== "en");

// Subdivisions that must never be emitted.
//
// `iso-3166` ships the complete historical set with no flag distinguishing withdrawn entries
// (its iso31663 export tracks country-level changes only), and CLDR's deprecated-subdivision
// aliases are commented out upstream, so there is no mechanical way to detect these. They are
// curated, each verified against ISO 3166-2, and each carries its reason.
const EXCLUDED_SUBDIVISION_CODES = new Set([
  // Deprecated province aliases duplicating their autonomous community.
  "ES-PM",
  "ES-RI",
  "ES-S",

  // Denmark: the counties (amter) abolished by the 2007 municipal reform, plus the two special
  // municipalities merged at the same time. ISO 3166-2:DK is now only DK-81..DK-85.
  "DK-015",
  "DK-020",
  "DK-025",
  "DK-030",
  "DK-035",
  "DK-040",
  "DK-042",
  "DK-050",
  "DK-055",
  "DK-060",
  "DK-065",
  "DK-070",
  "DK-076",
  "DK-080",
  "DK-101",
  "DK-147",

  // Territories that ISO 3166-1 gives their own country code AND ISO 3166-2 lists as a
  // subdivision of the metropolitan state. Offered in both places, the same address can be
  // recorded two ways ("Netherlands / Aruba" vs "Aruba"), so they are kept only as countries —
  // which is how CLDR models them and how the web app already selects them.
  //
  // Note this is about postal identity, not sovereignty: France's Guadeloupe, Martinique,
  // Réunion and Mayotte stay, because they are French départements using French addressing.
  // Åland (FI-01) stays for the same reason, despite holding the country code AX.
  "NL-AW", // Aruba
  "NL-CW", // Curaçao
  "NL-SX", // Sint Maarten
  // The same three islands are the subdivisions of BQ ("Caribbean Netherlands"), so listing
  // them under NL as well offers each one twice.
  "NL-BQ1", // Bonaire; see BQ-BO
  "NL-BQ2", // Saba; see BQ-SA
  "NL-BQ3", // Sint Eustatius; see BQ-SE
  "US-AS", // American Samoa
  "US-GU", // Guam
  "US-MP", // Northern Mariana Islands
  "US-PR", // Puerto Rico
  "US-UM", // United States Minor Outlying Islands
  "US-VI", // United States Virgin Islands
  "FR-NC", // Nouvelle-Calédonie
  "FR-PF", // Polynésie française
  "FR-BL", // Saint-Barthélemy
  "FR-MF", // Saint-Martin
  "FR-PM", // Saint-Pierre-et-Miquelon
  "FR-TF", // Terres australes françaises
  "FR-WF", // Wallis-et-Futuna
  "CN-HK", // Hong Kong
  "CN-MO", // Macao
  "CN-TW", // Taiwan

  // A city and the district around it hold separate ISO codes and the same name, so the list
  // offered the same place twice ("Lankaran City" beside "Lankaran District") and a member had
  // to know which administrative unit they lived in. The surrounding unit is kept, since it is
  // the larger area, and renamed plainly below.
  "AZ-LA", // Lankaran city; AZ-LAN is the rayon
  "AZ-SA", // Shaki city; AZ-SAK is the rayon
  "AZ-YE", // Yevlakh city; AZ-YEV is the rayon
  "EE-205", // Hiiumaa municipality; EE-39 is the county
  "EE-663", // Rakvere linn; EE-661 is the rural municipality
  "EE-714", // Saaremaa municipality; EE-74 is the county
  "EE-793", // Tartu linn; EE-796 is the rural municipality
  "EE-897", // Viljandi linn; EE-899 is the rural municipality
  "EE-919", // Võru linn; EE-917 is the rural municipality
  "HU-VM", // Veszprém city; HU-VE is the county
  "KZ-75", // Almaty city; KZ-19 is the region
  "LA-VT", // Vientiane prefecture; LA-VI is the province
  "MZ-MPM", // Maputo city; MZ-L is the province
  "TW-CYI", // Chiayi city; TW-CYQ is the county
  "TW-HSZ", // Hsinchu city; TW-HSQ is the county
  "UZ-TK", // Tashkent city; UZ-TO is the province

  // Deleted by ISO amendment 2019-11-22, which neither iso-3166 nor CLDR has applied — both
  // still ship these codes, so they agree with each other and are both wrong. Only the ISO
  // change record reveals them.
  "PK-TA", // Federally Administered Tribal Areas -> merged into Khyber Pakhtunkhwa (2018)
  "GH-BA", // Brong-Ahafo -> split into Ahafo, Bono and Bono East (2018)

  // Luxembourg: the three districts abolished in 2015. ISO 3166-2:LU is now the 12 cantons, and
  // each district duplicates the canton of the same name (LU-D beside LU-DI "Diekirch").
  "LU-D",
  "LU-G",
  "LU-L",

  // Groupings that contain other rows in the same list. These would be removed automatically by
  // the leaf rule below, except that iso-3166 records every one of their children with the
  // country as parent, so the nesting is invisible to it.
  "GQ-C", // Región Continental: contains the mainland provinces
  "GQ-I", // Región Insular: contains the island provinces
  "ID-JW", // Jawa
  "ID-KA", // Kalimantan
  "ID-ML", // Maluku
  "ID-NU", // Nusa Tenggara
  "ID-PP", // Papua
  "ID-SL", // Sulawesi
  "ID-SM", // Sumatera
]);

// Parent subdivisions kept despite containing other rows, because dropping them would lose an
// identity people actually use for an address.
// Parent subdivisions kept despite containing other rows. Empty by design: the leaf rule is
// applied without exception, so Serbia lists its districts rather than Vojvodina and
// Kosovo-Metohija, and Saint Kitts and Nevis lists its parishes rather than the two islands.
// Populate this only for a case where the grouping is genuinely the address people write.
const KEEP_PARENT_CODES = new Set([]);

// Codes that another *surviving* subdivision declares as its `parent`. An address needs the leaf,
// and offering both reads as a duplicate ("Ilhas de Sotavento" beside the 14 municipalities inside
// it). Computed against the post-exclusion set: a parent whose only children are excluded is not
// redundant and must stay — that is what keeps the Balearics, La Rioja and Cantabria in the
// Spanish list once their deprecated province aliases are dropped.
function redundantParents(cc) {
  const surviving = new Set(
    iso31662
      .filter((r) => r.code.startsWith(`${cc}-`) && !EXCLUDED_SUBDIVISION_CODES.has(r.code))
      .map((r) => r.code),
  );
  return new Set(
    iso31662
      .filter((r) => surviving.has(r.code) && surviving.has(r.parent))
      .map((r) => r.parent)
      .filter((code) => !KEEP_PARENT_CODES.has(code)),
  );
}

const LOCALIZED_NAME_OVERRIDES = {
  es: { "ES-NC": "Comunidad Foral de Navarra" },
};

// esosedi region code -> official ISO 3166-2 code, for entries whose esosedi code
// points at the wrong (or no) official subdivision and whose names are too far
// apart for the name/fuzzy matcher to bridge.
const ESOSEDI_CODE_REMAP = {
  // esosedi's "Region of Murcia" carries code MU, which direct-matches the PROVINCE
  // ES-MU; the entry (and its translations) belongs to the autonomous community ES-MC.
  // The province then correctly falls back to its bare ISO name "Murcia".
  ES: { MU: "MC" },
  // esosedi's "Prague" carries code PR; the official code is CZ-10 ("Praha, Hlavní
  // město"), unreachable by name matching ("Prague" vs "Praha").
  CZ: { PR: "10" },
};

const BASE_NAME_OVERRIDES = {
  // The surviving half of each city/district pair, named plainly now that it stands alone.
  "AZ-LAN": "Lankaran",
  "AZ-SAK": "Shaki",
  "AZ-YEV": "Yevlakh",
  "EE-39": "Hiiumaa",
  "EE-661": "Rakvere",
  "EE-74": "Saaremaa",
  "EE-796": "Tartu",
  "EE-899": "Viljandi",
  "EE-917": "Võru",
  "HU-VE": "Veszprém",
  "KZ-19": "Almaty",
  "LA-VI": "Vientiane",
  "MZ-L": "Maputo",
  "TW-CYQ": "Chiayi",
  "TW-HSQ": "Hsinchu",
  "UZ-TO": "Tashkent",
  // Upstream truncated this to "Archipelago of San Andrés", a form no source uses, dropping two
  // of the three islands. ISO's full name is the only complete one, and Colombia's list is
  // Spanish and multi-word throughout ("Norte de Santander"), so it fits.
  "CO-SAP": "San Andrés, Providencia y Santa Catalina",
  // ISO and CLDR both say "El Callao"; upstream dropped the article.
  "PE-CAL": "El Callao",
  // India merged Dadra and Nagar Haveli with Daman and Diu into one union territory in 2020
  // (ISO deleted IN-DN and IN-DD). Upstream still carries only the old "Daman and Diu".
  "IN-DH": "Dadra and Nagar Haveli and Daman and Diu",
  // Kazakhstan: upstream has this pair inverted — KZ-75 is the CITY and KZ-19 the REGION, but
  // KZ-75 arrived carrying "oblysy" (Kazakh for region). Verified against ISO 3166-2:KZ.
  // Denmark's five regions arrived in four different shapes ("Capital Region of Denmark",
  // "Region Zealand", "Southern Denmark"). Aligned to CLDR's set, which is internally consistent.
  // Denmark is a live market, so the list being uniform matters more than usual.
  "DK-84": "Capital Region",
  "DK-82": "Central Denmark",
  "DK-81": "Northern Denmark",
  "DK-85": "Zealand",
  // Upstream has no English name for BH-14, so it fell back to the ISO transliteration
  // "Al Janūbīyah" while its three siblings are plain English.
  "BH-14": "Southern Governorate",
  // Malta reuses names across its two islands and ISO separates them with the island name.
  // Upstream drops the qualifier, leaving two identical-looking options.
  "MT-65": "Żebbuġ Għawdex", // Gozo; MT-66 is Żebbuġ on Malta
  // ISO comma-inverted display forms, uncovered by esosedi ("London, City of").
  "GB-LND": "City of London",
  "GB-BST": "City of Bristol",
  "GB-EDH": "City of Edinburgh",
  "GB-VGL": "Vale of Glamorgan", // ISO: "Vale of Glamorgan, The"
  "IT-BZ": "Bolzano", // ISO: "Bolzano, Bozen" (bilingual it/de form)
  // Upstream covers 28 of Iran's 31 provinces in English; these three fell back to the ISO
  // transliteration, which reads as inconsistent beside "South Khorasan" and "Razavi Khorasan".
  "IR-03": "East Azerbaijan",
  "IR-04": "West Azerbaijan",
  "IR-28": "North Khorasan",
  // Estonian counties whose name collides with a same-named municipality. The other nine
  // counties already carry "County"; these two were the outliers.
  // Estonian urban (linn) vs rural (vald) municipality pairs: the city keeps the plain
  // name, the rural municipality gets the Estonian "vald" qualifier. NOTE: which code
  // is the vald differs per pair — verified against ISO categories.
  // esosedi collapses these onto a neighbour's name; curated to match the country's style.
  // Upstream still carries Morocco's pre-2015 regions. "Fès-Boulemane" contains the province
  // name "Boulemane", so it matches MA-BOM by containment; pin the province to its own name.
  "MA-BOM": "Boulemane",
  "YE-SN": "Sana'a Governorate", // matches "'Adan Governorate" style
  "YE-SA": "Amanat Al Asimah", // capital municipality (Amānat al ‘Āşimah)
};

const i18n = Object.fromEntries(
  LANGS.map((l) => [l, JSON.parse(fs.readFileSync(path.join(I18N_DIR, `${l}.json`), "utf-8"))]),
);

// ---- official reference from iso-3166 ----
const officialCountryName = Object.fromEntries(iso31661.map((c) => [c.alpha2, c.name]));

// per-country: official subdivision code (sub part) -> official name
const officialSubs = {};
for (const s of iso31662) {
  const [cc, sub] = s.code.split("-");
  (officialSubs[cc] ||= new Map()).set(sub, s.name);
}

// ---- build ----
const countriesOut = {};
const countriesLocalized = Object.fromEntries(LOCALIZED_LANGS.map((l) => [l, {}]));
const report = {
  generatedFrom: "iso-3166 (region set + codes) + esosedi/3166 (localized names, MIT)",
  langs: LANGS,
  codeFormat: "ISO 3166-2 full code (e.g. ES-AN)",
  granularity: "ISO 3166-2 leaf level (groupings and withdrawn units excluded)",
  methodCounts: {},
  unmappedEsosediRegions: [], // esosedi regions that don't map to any official ISO 3166-2 code
  baseNameCollisionsResolved: [], // base names reverted to ISO canonical to break collisions
  suffixesStripped: { total: 0, byCountry: {} }, // renames visible in the data diff
  suffixStripSkipped: [], // {country, code, name, reason: override|exempt|generic-remainder|qualifier-remainder|collision}
  localizedSuffixesStripped: { total: 0, byLang: {} }, // localized admin-type words removed ("Prefectura de X" -> "X")
  localizedStrippedToBase: 0, // localized entries whose stripped form equals the English base (dropped, fall back)
  localizedStripSkipped: [], // {country, lang, code, name, reason: override|too-short|lowercase-remainder|generic-remainder|collision}
  englishCopiesDropped: 0, // localized entries identical to the English name (untranslated upstream copies)
  localizedEntriesDropped: [], // localized entries dropped (collided within their language)
};
const bump = (m) => (report.methodCounts[m] = (report.methodCounts[m] || 0) + 1);

const enDb = i18n.en;
let statesCountries = 0,
  regionsTotal = 0,
  localizedRegions = 0;
const duplicateViolations = [];

// Aggregates for the eager, browser-safe bundle (the package's only runtime data).
const allStates = {}; // cc -> { fullCode -> baseName }
const allStatesLocalized = {}; // cc -> { lang -> { fullCode -> name } }

// Country set = official ISO 3166-1 (alpha2). Subdivision set/codes = official ISO 3166-2.
for (const cc of iso31661.map((c) => c.alpha2).sort()) {
  // ---- country names ----
  countriesOut[cc] = {
    name: (enDb[cc] && enDb[cc].name) || officialCountryName[cc],
  };
  for (const lang of LOCALIZED_LANGS) {
    const n = i18n[lang][cc] && i18n[lang][cc].name;
    if (n && isValidLocalizedName(lang, n)) countriesLocalized[lang][cc] = n;
  }

  // ---- subdivisions: full official ISO 3166-2 set from iso-3166 ----
  const officialMap = officialSubs[cc]; // Map(sub -> iso name)
  const parentCodes = redundantParents(cc);
  if (!officialMap || !officialMap.size) continue;

  // Map esosedi's localized names onto official codes (sub -> {names}).
  const esosediBySub = new Map();
  const usedOfficial = new Set();
  for (const r of enDb[cc] ? enDb[cc].regions || [] : []) {
    // Untranslated layers repeat the English name with the country appended ("Córdoba
    // Province, Argentina"). Strip it once, here, so neither the code matching nor the emitted
    // localized names ever see it; the localized type-word strip then reduces what is left to
    // the bare name, which is dropped as a redundant copy of the English base.
    const names = Object.fromEntries(
      Object.entries(regionNamesAllLangs(i18n, LANGS, cc, r.iso)).map(([lang, name]) => [
        lang,
        stripCountryTail(name, [countriesOut[cc].name, officialCountryName[cc]]),
      ]),
    );
    const remapped = ESOSEDI_CODE_REMAP[cc]?.[r.iso];
    const { code, method } = remapped
      ? { code: remapped, method: "remap" }
      : resolveOfficialCode(r.iso, names, officialMap, usedOfficial, countriesOut[cc].name);
    bump(method.startsWith("fuzzy") ? "fuzzy" : method);
    if (code === null) {
      report.unmappedEsosediRegions.push({
        country: cc,
        esosediCode: r.iso,
        name: names.en || r.name,
      });
      continue;
    }
    usedOfficial.add(code);
    esosediBySub.set(code, names);
  }

  const base = {}; // full ISO code -> English/base name
  const localized = Object.fromEntries(LOCALIZED_LANGS.map((l) => [l, {}]));

  for (const [sub, isoName] of officialMap) {
    const fullCode = `${cc}-${sub}`;
    if (EXCLUDED_SUBDIVISION_CODES.has(fullCode)) continue;
    if (parentCodes.has(fullCode)) continue;
    const names = esosediBySub.get(sub);
    // Prefer esosedi's English name (proper English) over the ISO canonical name (often local).
    base[fullCode] = BASE_NAME_OVERRIDES[fullCode] ?? ((names && names.en) || isoName);
    regionsTotal++;
    if (names) {
      let any = false;
      for (const lang of LOCALIZED_LANGS) {
        // A "localization" identical to the English name is upstream contamination
        // (whole layers are untranslated English copies: hi/pt/ja/he, partially ar).
        // Dropping it lets the code fall back to the (suffix-stripped) base name.
        if (!names[lang]) continue;
        if (names[lang] === names.en) {
          report.englishCopiesDropped++;
          continue;
        }
        localized[lang][fullCode] = names[lang];
        any = true;
      }
      if (any) localizedRegions++;
    }
    // Apply curated localized-name overrides (runs even when esosedi has no entry).
    for (const lang of LOCALIZED_LANGS) {
      const override = LOCALIZED_NAME_OVERRIDES[lang]?.[fullCode];
      if (override) localized[lang][fullCode] = override;
    }
  }

  resolveBaseNameCollisions(cc, base, officialMap, report);
  stripAdminSuffixes(cc, base, BASE_NAME_OVERRIDES, report, officialMap);
  stripLocalizedAdminTypes(cc, base, localized, LOCALIZED_NAME_OVERRIDES, report);
  resolveLocalizedCollisions(cc, base, localized, LOCALIZED_LANGS, report);
  duplicateViolations.push(...collectDuplicateEffectiveNames(cc, base, localized, LANGS));

  const localizedClean = Object.fromEntries(
    Object.entries(localized).filter(([, v]) => Object.keys(v).length),
  );
  allStates[cc] = base;
  allStatesLocalized[cc] = localizedClean;
  statesCountries++;
}

if (duplicateViolations.length) {
  console.error(
    "DUPLICATE EFFECTIVE SUBDIVISION NAMES — add the codes to BASE_NAME_OVERRIDES or fix the upstream mapping:",
  );
  for (const v of duplicateViolations) {
    console.error(`  ${v.country} [${v.lang}] "${v.name}": ${v.codes.join(", ")}`);
  }
  process.exit(1);
}

fs.writeFileSync(
  path.join(__dirname, "reconciliation-report.json"),
  JSON.stringify(report, null, 2) + "\n",
);

// ---- eager, browser-safe bundle (no fs at runtime) ----
// Plain ESM + CJS modules so bundlers (Vite/Next) inline them and Node/jest load them directly.
const payloads = [
  ["COUNTRIES", countriesOut],
  ["COUNTRIES_LOCALIZED", countriesLocalized],
  ["STATES", allStates],
  ["STATES_LOCALIZED", allStatesLocalized],
];
const header = "// AUTO-GENERATED by scripts/build-data.mjs. Do not edit.\n";

const bundleJs =
  header +
  payloads.map(([name, data]) => `export const ${name} = ${JSON.stringify(data)};\n`).join("");
fs.writeFileSync(path.join(DATA_DIR, "bundle.js"), bundleJs);

const bundleCjs =
  header +
  payloads.map(([name, data]) => `const ${name} = ${JSON.stringify(data)};\n`).join("") +
  `module.exports = { ${payloads.map(([name]) => name).join(", ")} };\n`;
fs.writeFileSync(path.join(DATA_DIR, "bundle.cjs"), bundleCjs);

const bundleDts =
  header +
  "export declare const COUNTRIES: Record<string, { name: string }>;\n" +
  "export declare const COUNTRIES_LOCALIZED: Record<string, Record<string, string>>;\n" +
  "export declare const STATES: Record<string, Record<string, string>>;\n" +
  "export declare const STATES_LOCALIZED: Record<string, Record<string, Record<string, string>>>;\n";
fs.writeFileSync(path.join(DATA_DIR, "bundle.d.ts"), bundleDts);

console.log("countries:", Object.keys(countriesOut).length);
console.log(
  "countries with subdivisions:",
  statesCountries,
  "| official ISO 3166-2 subdivisions:",
  regionsTotal,
);
console.log(
  "subdivisions with >=1 localized name:",
  localizedRegions,
  `(${((localizedRegions / regionsTotal) * 100).toFixed(0)}%, rest fall back to base name)`,
);
console.log("esosedi name-mapping methods:", report.methodCounts);
console.log(
  "unmapped esosedi regions (localization skipped):",
  report.unmappedEsosediRegions.length,
);
console.log(
  "duplicate-name fixes: base names reverted to ISO:",
  report.baseNameCollisionsResolved.length,
  "| localized entries dropped:",
  report.localizedEntriesDropped.length,
);
console.log(
  "admin-type suffixes stripped:",
  report.suffixesStripped.total,
  "| kept (override/exempt/generic/qualifier/collision):",
  report.suffixStripSkipped.length,
);
console.log(
  "untranslated English copies dropped from localized layers:",
  report.englishCopiesDropped,
);
console.log(
  "localized admin-type words stripped:",
  report.localizedSuffixesStripped.total,
  "| became identical to base (dropped):",
  report.localizedStrippedToBase,
  "| kept:",
  report.localizedStripSkipped.length,
  "| by lang:",
  report.localizedSuffixesStripped.byLang,
);
