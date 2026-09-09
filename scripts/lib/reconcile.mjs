// Reconciling esosedi regions onto official ISO 3166-2 codes.

import { displayIsoName, normalize, ratio } from "./text.mjs";
import { isValidLocalizedName } from "./validate.mjs";

// Collect every name we know for a db region, across all langs, by matching the region iso within each lang file.
export function regionNamesAllLangs(i18n, langs, cc, dbRegionIso) {
  const names = {};
  for (const lang of langs) {
    const entry = i18n[lang][cc];
    if (!entry || !entry.regions) continue;
    const r = entry.regions.find((x) => x.iso === dbRegionIso);
    if (r && r.name && isValidLocalizedName(lang, r.name)) names[lang] = r.name;
  }
  return names;
}

// Accepts every name the country goes by, because the sources disagree: upstream calls BS
// "The Bahamas" while its own subdivision names end ", Bahamas", so matching a single spelling
// strips nothing.
export function stripCountryTail(name, countryNames) {
  const candidates = (Array.isArray(countryNames) ? countryNames : [countryNames]).filter(Boolean);
  for (const candidate of candidates) {
    for (const form of [candidate, candidate.replace(/^The /i, "")]) {
      const tail = `, ${form}`;
      if (form && name.endsWith(tail)) return name.slice(0, -tail.length);
    }
  }
  return name;
}

// ISO stores some names comma-inverted ("Valenciana, Comunidad"). Compare against that AND the
// un-inverted display form, or an inverted entry looks like a mismatch and loses its own name to a
// similarly-spelled neighbour — which is how ES-VC's name came to sit on the province ES-V.
function officialForms(offName) {
  return [...new Set([normalize(offName), normalize(displayIsoName(offName))])].filter(Boolean);
}

function overlaps(cn, on) {
  if (cn.length < 3) return false;
  return cn === on || (cn.length >= 4 && on.includes(cn)) || (on.length >= 4 && cn.includes(on));
}

// Does any candidate name corroborate this official name?
function namesAgree(candidateNames, offName) {
  return officialForms(offName).some((on) => candidateNames.some((cn) => overlaps(cn, on)));
}

// Generic administrative words carried by upstream names but not by the ISO canonical
// ("Tehran Province" vs "Tehrān"). Stripped only for the equivalence test below.
const ADMIN_WORD =
  /\b(province|prefecture|governorate|department|district|division|region|county|municipality|oblast|krai|kray|okrug|voivodeship|state|territory|emirate|canton|parish|commune|of|the|and|de|del|la|le)\b/g;

function bareName(s) {
  return normalize(String(s).toLowerCase().replace(ADMIN_WORD, " "));
}

/**
 * Is this candidate the SAME place as the official name, ignoring administrative wording?
 *
 * Deliberately exact after stripping, not containment. Containment is what let the old region
 * "Tadla-Azilal" claim the province "Azilal", and "Santa Rosa Department, Guatemala" claim
 * "Guatemala" — a longer name swallowing a shorter, unrelated one. Overriding a code the
 * upstream source itself asserted needs stronger evidence than a shared substring.
 */
function isEquivalent(candidateNames, offName) {
  const forms = officialForms(offName).map(bareName).filter(Boolean);
  const bare = candidateNames.map(bareName).filter((s) => s.length >= 3);
  return forms.some((on) => bare.some((cn) => cn === on));
}

// The unused official code that is unambiguously the same place, or null.
function findEquivalent(candidateNames, officialMap, usedOfficial) {
  for (const [offCode, offName] of officialMap) {
    if (usedOfficial.has(offCode)) continue;
    if (isEquivalent(candidateNames, offName)) return offCode;
  }
  return null;
}

// Word tokens, normalized and sorted, so that names differing only in word order compare equal
// ("Razavi Khorasan" vs ISO's "Khorāsān-e Raẕavī"). Single-letter tokens are connectives
// (the Persian ezafe "-e", Spanish "y") and carry no identity.
function sortedTokens(s) {
  return String(s)
    .toLowerCase()
    .replace(ADMIN_WORD, " ")
    .split(/[^\p{L}\p{N}]+/u)
    .map(normalize)
    .filter((t) => t.length > 1)
    .sort()
    .join("");
}

// Best similarity between a name and an official name, over both ISO display forms and with
// word order disregarded.
function similarity(name, offName) {
  const bare = bareName(name);
  const tokens = sortedTokens(name);
  return Math.max(
    ...officialForms(offName).flatMap((on) => [ratio(bare, bareName(on))]),
    ...[ratio(tokens, sortedTokens(offName))],
  );
}

/**
 * Which code does this English name really belong to?
 *
 * Returns another code only when it fits materially better than the one upstream asserted.
 * Transliteration puts exact matching out of reach here — ISO's "Kordestān" against upstream's
 * "Kurdistan", "Beyləqan" against "Beylagan" — so the test is comparative: a name stays on its
 * own code unless some other code is a decisively better home for it.
 */
function findBetterHome(englishName, dbIso, officialMap, usedOfficial) {
  if (bareName(englishName).length < 4) return null;

  const own = officialMap.has(dbIso) ? similarity(englishName, officialMap.get(dbIso)) : 0;
  let best = null;
  for (const [offCode, offName] of officialMap) {
    if (offCode === dbIso || usedOfficial.has(offCode)) continue;
    const r = similarity(englishName, offName);
    if (!best || r > best.r) best = { code: offCode, r };
  }
  if (!best) return null;
  return best.r >= 0.72 && best.r - own >= 0.3 ? best.code : null;
}

// First unused official code matching by name. Exact matches are preferred over containment so
// that prefix pairs (Kermān vs Kermānshāh) do not depend on iteration order.
function findByName(candidateNames, officialMap, usedOfficial, candidateRaw) {
  for (const [offCode, offName] of officialMap) {
    if (usedOfficial.has(offCode)) continue;
    const forms = officialForms(offName);
    if (forms.some((on) => candidateNames.some((cn) => cn.length >= 3 && cn === on)))
      return offCode;
  }
  for (const [offCode, offName] of officialMap) {
    if (usedOfficial.has(offCode)) continue;
    if (differBySubstantiveWord(candidateRaw, offName)) continue;
    const forms = officialForms(offName);
    if (forms.some((on) => candidateNames.some((cn) => overlaps(cn, on)))) return offCode;
  }
  return null;
}

// Words that carry no identity, so their presence on one side only is not a difference.
const FILLER = new Set([
  "of",
  "the",
  "and",
  "og",
  "et",
  "de",
  "del",
  "la",
  "le",
  "les",
  "y",
  "e",
  "i",
  "va",
  "province",
  "prefecture",
  "governorate",
  "department",
  "district",
  "division",
  "region",
  "county",
  "municipality",
  "oblast",
  "krai",
  "okrug",
  "canton",
  "parish",
  "commune",
  "state",
  "territory",
  "city",
  "autonomous",
  "special",
  "administrative",
  // Type words in the local language, which ISO keeps and upstream usually drops: ISO's
  // "Anhui Sheng" is upstream's "Anhui", "Madrid, Comunidad de" is "Madrid".
  "sheng",
  "shi",
  "zizhiqu",
  "zhuangzu",
  "huizu",
  "uygur",
  "novads",
  "pilseta",
  "comunidad",
  "comunidade",
  "comuna",
  "provincia",
  "provincie",
  "departamento",
  "distrito",
  "municipio",
  "estado",
  "regione",
  "regiao",
  "voivodeship",
  "zupanija",
  "megye",
  "apskritis",
  "maakond",
  "fylke",
  "amt",
]);

function substantiveWords(name) {
  return new Set(
    String(name)
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .map(normalize)
      .filter((w) => w.length > 2 && !FILLER.has(w)),
  );
}

/**
 * Do these name a different place, despite one containing the other?
 *
 * Containment is a weak signal when administrative units merge or split. Norway's pre-2020
 * "Finnmark" is a substring of today's "Troms og Finnmark", and Morocco's abolished region
 * "Fès-Boulemane" contains the province "Boulemane" — in both cases the substring match bound a
 * stale name onto a current code. A word that carries identity and appears on only one side
 * means they are not the same place; filler and administrative words do not count.
 */
function differBySubstantiveWord(candidateRaw, offName) {
  const official = substantiveWords(offName);
  if (!official.size) return false;

  const candidates = (candidateRaw ?? []).map(substantiveWords).filter((w) => w.size > 0);
  if (!candidates.length) return false;

  // Inflection is not a difference: Latvian "Valmieras Novads" against "Valmiera" is the same
  // word declined, whereas Norway's "Troms" against "Finnmark" is a different place.
  const near = (word, pool) => [...pool].some((w) => w === word || ratio(w, word) >= 0.85);

  // Every usable candidate spelling has to disagree before we reject the match.
  return candidates.every((words) => {
    const missing = [...official].some((w) => !near(w, words));
    const extra = [...words].some((w) => !near(w, official));
    return missing || extra;
  });
}

// Closest unused official code by edit distance, or null below the confidence threshold.
function findByFuzzy(candidateNames, officialMap, usedOfficial) {
  let best = null;
  for (const [offCode, offName] of officialMap) {
    if (usedOfficial.has(offCode)) continue;
    const on = normalize(offName);
    if (on.length < 4) continue;
    for (const cn of candidateNames) {
      if (cn.length < 4) continue;
      const r = ratio(cn, on);
      if (r >= 0.82 && (!best || r > best.r)) best = { code: offCode, r };
    }
  }
  return best;
}

// Resolve one db region -> official subdivision code.
export function resolveOfficialCode(dbIso, names, officialMap, usedOfficial, countryName) {
  // Raw (unnormalized) names are kept alongside, because the equivalence test strips whole
  // administrative words and needs the word boundaries that normalization removes.
  const rawNames = Object.values(names).map((n) => stripCountryTail(n, countryName));
  const candidateNames = [...new Set(rawNames.map(normalize).concat(normalize(dbIso)))].filter(
    Boolean,
  );

  // 1. Direct code match, but only when the names corroborate it. Upstream's `iso` field is
  //    sometimes that source's own numbering rather than ISO 3166-2 — esosedi's Iranian "07" is
  //    Tehran, while ISO's IR-07 is Fārs — and taking the code on trust silently bound all 31
  //    provinces to the wrong subdivision. A contradicted code loses to any name or fuzzy match,
  //    and is only kept when nothing else fits at all.
  const codeIsFree = officialMap.has(dbIso) && !usedOfficial.has(dbIso);
  if (codeIsFree) {
    if (namesAgree(candidateNames, officialMap.get(dbIso))) {
      return { code: dbIso, method: "code" };
    }
    // Contradicted. Only an unambiguous equivalence may take the code away; anything weaker
    // (a shared substring, a close spelling) is more likely noise than evidence, and the
    // upstream code is then the better guess.
    //
    // Judged on the ENGLISH name alone. The other language fields are not reliable enough to
    // overrule a code: upstream has Azerbaijan's Balakan and Beylagan entries holding each
    // other's de/fr/es/ru names, so trusting those would swap the pair even though the code
    // and the English name agree.
    const english = names.en ? stripCountryTail(names.en, countryName) : "";
    const equivalent = english ? findEquivalent([english], officialMap, usedOfficial) : null;
    if (equivalent && equivalent !== dbIso) {
      return { code: equivalent, method: "name-over-code" };
    }
    const better = english ? findBetterHome(english, dbIso, officialMap, usedOfficial) : null;
    if (better) return { code: better, method: "name-over-code" };
    return { code: dbIso, method: "code" };
  }

  // 2. exact / containment on normalized names (skip already-used official codes)
  const byName = findByName(candidateNames, officialMap, usedOfficial, rawNames);
  if (byName) return { code: byName, method: "name" };

  // 3. fuzzy fallback
  const best = findByFuzzy(candidateNames, officialMap, usedOfficial);
  if (best) return { code: best.code, method: `fuzzy(${best.r.toFixed(2)})` };

  // Not part of official ISO 3166-2 -> drop (caller logs it).
  return { code: null, method: "dropped-non-iso" };
}
