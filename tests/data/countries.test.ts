// Per-country expectations for the subdivision lists QA reported.
//
// Each case records what a correct address dropdown looks like for that country, and why.
// Where a report turned out NOT to be a defect, the expectation pins the current behaviour so
// nobody "fixes" it later — see Azerbaijan.

import { getStatesOfCountry } from "../../src/index.js";
import { fold } from "./shared.js";

const names = (cc: string) => getStatesOfCountry(cc, "en").map((s) => s.name);
const codes = (cc: string) => getStatesOfCountry(cc, "en").map((s) => s.code);
const has = (cc: string, name: string) => names(cc).some((n) => fold(n) === fold(name));
const countOf = (cc: string, name: string) => names(cc).filter((n) => fold(n) === fold(name)).length;

describe("Azerbaijan", () => {
  // ISO nests eight subdivisions under the autonomous republic; the republic itself must go.
  it("drops Nakhchivan Autonomous Republic but keeps its districts", () => {
    expect(has("AZ", "Nakhchivan Autonomous Republic")).toBe(false);
    for (const child of ["Ordubad", "Şahbuz", "Sədərək", "Şərur", "Culfa", "Babək"]) {
      expect(has("AZ", child)).toBe(true);
    }
    expect(codes("AZ")).toHaveLength(74);
  });

  // A city and the rayon around it hold separate ISO codes with the same name, so the list
  // offered the same place twice and a member had to know which unit they lived in. Only the
  // rayon is kept, under the plain name.
  it("offers each city/rayon place once, under the plain name", () => {
    for (const place of ["Lankaran", "Shaki", "Yevlakh"]) {
      expect(countOf("AZ", place)).toBe(1);
      expect(has("AZ", `${place} City`)).toBe(false);
      expect(has("AZ", `${place} District`)).toBe(false);
    }
  });
});

describe("Bangladesh", () => {
  it("lists the 64 districts and none of the 8 divisions", () => {
    expect(codes("BD")).toHaveLength(64);
    for (const division of ["Barisal", "Chittagong", "Dhaka Division", "Mymensingh Division"]) {
      expect(has("BD", division)).toBe(false);
    }
    // The districts keep the current ISO spellings.
    expect(has("BD", "Barishal")).toBe(true);
    expect(has("BD", "Chattogram")).toBe(true);
  });
});

describe("Cape Verde", () => {
  it("lists the 22 municipalities and neither island group", () => {
    expect(codes("CV")).toHaveLength(22);
    expect(has("CV", "Ilhas de Barlavento")).toBe(false);
    expect(has("CV", "Ilhas de Sotavento")).toBe(false);
    expect(has("CV", "Praia")).toBe(true);
  });
});

describe("Denmark", () => {
  // ISO 3166-2:DK is only the five post-2007 regions; the counties were withdrawn.
  it("lists exactly the five current regions", () => {
    expect(codes("DK").sort()).toEqual(["DK-81", "DK-82", "DK-83", "DK-84", "DK-85"]);
    for (const abolished of ["Copenhagen County", "Frederiksborg", "Roskilde", "Viborg"]) {
      expect(has("DK", abolished)).toBe(false);
    }
  });
});

describe("Equatorial Guinea", () => {
  it("lists the eight provinces and neither region", () => {
    expect(codes("GQ")).toHaveLength(8);
    expect(has("GQ", "Región Continental")).toBe(false);
    expect(has("GQ", "Región Insular")).toBe(false);
    expect(has("GQ", "Bioko Norte")).toBe(true);
  });
});

describe("Guatemala", () => {
  // GT-01 is "Guatemala" — the department containing the capital. It was being labelled
  // "Santa Rosa Department", so Guatemala vanished and Santa Rosa appeared twice.
  it("names GT-01 Guatemala and lists Santa Rosa once", () => {
    expect(has("GT", "Guatemala")).toBe(true);
    expect(countOf("GT", "Santa Rosa")).toBe(1);
    expect(codes("GT")).toHaveLength(22);
  });
});

describe("Guinea", () => {
  it("does not list Labé twice under two spellings", () => {
    const labe = names("GN").filter((n) => fold(n) === fold("Labe"));
    expect(labe).toHaveLength(1);
  });
});

describe("Indonesia", () => {
  it("lists the 38 provinces and none of the geographical units", () => {
    expect(codes("ID")).toHaveLength(38);
    for (const unit of ["Jawa", "Kalimantan", "Sulawesi", "Sumatera", "Nusa Tenggara"]) {
      expect(has("ID", unit)).toBe(false);
    }
  });

  it("does not list West Papua and Papua Barat as separate options", () => {
    expect(has("ID", "West Papua")).toBe(false);
    expect(has("ID", "Papua Barat")).toBe(true);
  });
});

describe("Iran", () => {
  // 28 of 31 provinces were carrying another province's name; Alborz and North Khorasan
  // were lost entirely and two provinces appeared twice under different spellings.
  it("lists all 31 provinces including the two that were missing", () => {
    expect(codes("IR")).toHaveLength(31);
    expect(has("IR", "Alborz")).toBe(true);
    expect(has("IR", "North Khorasan")).toBe(true);
  });

  it("does not list any province twice", () => {
    expect(countOf("IR", "Markazi")).toBe(1);
    const khorasans = names("IR").filter((n) => /khorasan/i.test(fold(n)));
    expect(new Set(khorasans.map(fold)).size).toBe(khorasans.length);
  });

  it("puts the right name on the codes that were swapped", () => {
    const byCode = new Map(getStatesOfCountry("IR", "en").map((s) => [s.code, s.name]));
    expect(fold(byCode.get("IR-07") ?? "")).toBe(fold("Fars"));
    expect(fold(byCode.get("IR-23") ?? "")).toBe(fold("Tehran"));
    expect(fold(byCode.get("IR-01") ?? "")).toBe(fold("Gilan"));
  });
});

describe("North Macedonia", () => {
  it("does not swap Centar and Centar Župa", () => {
    const byCode = new Map(getStatesOfCountry("MK", "en").map((s) => [s.code, s.name]));
    expect(fold(byCode.get("MK-814") ?? "")).toBe(fold("Centar"));
    expect(fold(byCode.get("MK-313") ?? "")).toBe(fold("Centar Župa"));
  });
});

describe("Spain", () => {
  // Live market. The autonomous communities go; the provinces beneath them stay. Four
  // single-province communities are renamed rather than removed.
  it("lists the 50 provinces plus Ceuta and Melilla", () => {
    expect(codes("ES")).toHaveLength(52);
    for (const community of ["Andalusia", "Catalonia", "Community of Madrid", "Region of Murcia"]) {
      expect(has("ES", community)).toBe(false);
    }
    for (const kept of ["Madrid", "Navarra", "Asturias", "Murcia", "Ceuta", "Melilla", "Granada"]) {
      expect(has("ES", kept)).toBe(true);
    }
  });
});

describe("Lithuania", () => {
  it("lists the 60 municipalities, not the counties above them", () => {
    expect(codes("LT")).toHaveLength(60);
    for (const county of ["Alytus County", "Kaunas County", "Vilnius County"]) {
      expect(has("LT", county)).toBe(false);
    }
    // A district municipality and its city municipality are separate ISO entities and both stay.
    expect(has("LT", "Alytus")).toBe(true);
    expect(has("LT", "Alytaus miestas")).toBe(true);
  });
});

describe("Luxembourg", () => {
  // The districts were abolished in 2015; ISO 3166-2:LU is now 12 cantons.
  it("lists the 12 cantons and none of the abolished districts", () => {
    expect(codes("LU")).toHaveLength(12);
    for (const district of ["Diekirch District", "Grevenmacher District", "Luxembourg District"]) {
      expect(has("LU", district)).toBe(false);
    }
    expect(has("LU", "Diekirch")).toBe(true);
  });
});

describe("Norway", () => {
  // Norway merged its counties in 2020; upstream still carries the pre-merger names, which are
  // substrings of the new ones ("Finnmark" inside "Troms og Finnmark").
  it("uses the post-2020 county names, not the merged-away ones", () => {
    for (const merged of ["Finnmark", "Vest-Agder", "Sør-Trøndelag", "Vestfold"]) {
      expect(has("NO", merged)).toBe(false);
    }
    for (const current of ["Troms og Finnmark", "Agder", "Trøndelag", "Vestfold og Telemark"]) {
      expect(has("NO", current)).toBe(true);
    }
  });
});

describe("Ghana", () => {
  // Brong-Ahafo was split into Ahafo, Bono and Bono East in 2018; ISO deleted GH-BA in the same
  // 2019-11-22 amendment that removed Pakistan's PK-TA.
  it("lists 16 regions without the split-up Brong-Ahafo", () => {
    expect(codes("GH")).toHaveLength(16);
    expect(has("GH", "Brong-Ahafo")).toBe(false);
    for (const successor of ["Ahafo", "Bono", "Bono East"]) {
      expect(has("GH", successor)).toBe(true);
    }
  });
});

describe("Pakistan", () => {
  // FATA merged into Khyber Pakhtunkhwa in 2018; ISO deleted PK-TA in 2019.
  it("lists 7 subdivisions without the Federally Administered Tribal Areas", () => {
    expect(codes("PK")).toHaveLength(7);
    expect(has("PK", "Federally Administered Tribal Areas")).toBe(false);
    expect(has("PK", "Khyber Pakhtunkhwa")).toBe(true);
  });
});

describe("Malta", () => {
  it("does not render a subdivision as a bare language code", () => {
    expect(has("MT", "mt")).toBe(false);
    expect(has("MT", "Rabat Għawdex")).toBe(true);
  });

  it("tells the two Żebbuġ and two Rabat entries apart by island", () => {
    expect(countOf("MT", "Żebbuġ Għawdex")).toBe(1);
    expect(countOf("MT", "Żebbuġ")).toBe(1);
    expect(countOf("MT", "Rabat")).toBe(1);
  });
});

describe("Dominican Republic", () => {
  it("lists the 31 provinces and the national district, without the 10 regions", () => {
    expect(codes("DO")).toHaveLength(32);
    for (const region of ["Ozama", "Valdesia", "Enriquillo", "Cibao Norte"]) {
      expect(has("DO", region)).toBe(false);
    }
    expect(has("DO", "Distrito Nacional")).toBe(true);
  });
});
