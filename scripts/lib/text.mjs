// Pure text helpers: normalization, edit distance, ISO display-name un-inversion.

// Latin letters that survive NFD as a single character, so stripping combining marks leaves them
// intact and the final [^a-z0-9] filter would DELETE them rather than fold them. Dropping the
// Azerbaijani schwa turned "Balakən" into "balakn", which matches no spelling of Balakan.
const LETTER_FOLDINGS = [
  [/ə/g, "a"],
  [/[øœ]/g, "o"],
  [/æ/g, "ae"],
  [/ł/g, "l"],
  [/[đð]/g, "d"],
  [/ı/g, "i"],
  [/ħ/g, "h"],
  [/ŋ/g, "n"],
  [/þ/g, "th"],
  [/ß/g, "ss"],
];

export function normalize(str) {
  let s = String(str).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  for (const [pattern, replacement] of LETTER_FOLDINGS) s = s.replace(pattern, replacement);
  // keep only latin alnum (CJK/Cyrillic drop out -> handled via en/latin langs)
  return s.replace(/[^a-z0-9]/g, "");
}

export function levenshtein(a, b) {
  const m = a.length,
    n = b.length;
  if (!m) return n;
  if (!n) return m;
  const dp = Array.from({ length: m + 1 }, (_, i) => i);
  for (let j = 1; j <= n; j++) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= m; i++) {
      const tmp = dp[i];
      dp[i] = Math.min(dp[i] + 1, dp[i - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[m];
}

export function ratio(a, b) {
  if (!a.length && !b.length) return 1;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}

// Un-invert the ISO comma form for display: "Asturias, Principado de" -> "Principado de Asturias".
export function displayIsoName(name) {
  const m = /^(.+), (.+)$/.exec(name);
  return m ? `${m[2]} ${m[1]}` : name;
}
