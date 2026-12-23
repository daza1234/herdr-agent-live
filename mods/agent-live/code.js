// Small helpers for drawing code: wrapping, coloring, languages. No Herdr imports, so Node can test them.

/** Rows of at most `cols` characters: { n: line number or 0 for a wrapped row, sign, from, to }. */
export function layoutRows(text, cols, diff) {
  const rows = [];
  let at = 0, n = 0;
  for (const line of text.split("\n")) {
    const sign = diff && /^[+\- ]/.test(line) ? line[0] : "";
    let from = at + sign.length;
    const end = at + line.length;
    n++;
    for (let first = true; first || from < end; first = false) {
      const to = Math.min(end, from + cols);
      rows.push({ n: first ? n : 0, sign, from, to });
      from = to;
    }
    at = end + 1;
  }
  return rows;
}

/** How many rows have started once `shown` characters are typed. */
export function rowsShown(rows, shown) {
  let lo = 0, hi = rows.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (rows[mid].from <= shown) lo = mid + 1; else hi = mid; }
  return Math.max(1, lo);
}

const HASH = /\.(py|sh|bash|ps1|psm1|ya?ml|toml|rb|r|jl|ini|conf|gitignore|dockerfile)$/i;
const DASH = /\.(lua|luau|sql|hs)$/i;
const PLAIN = /\.(md|txt|csv|log)$/i;
const WORDS = "abstract and as async await break case catch class const continue def default del delete do elif else elseif end enum except export extends extern false finally fn for foreach from func function if impl implements import in instanceof interface internal is lambda let local loop match mod mut namespace new nil none not null of or override package pass private protected pub public raise readonly ref repeat return self sizeof static struct super switch then this throw trait true try type typeof undefined unless until use using var virtual void when where while with yield";
const KEYWORDS = new Set([...WORDS.split(" "), "None", "True", "False"]);

/** Splits one row into [kind, text]: comment, string, number, keyword, call or "". */
export function tokens(row, path = "", run = false) {
  if (PLAIN.test(path) || !row) return [["", row]];
  const comment = run || HASH.test(path) ? "(?:^|(?<=\\s))#.*" : DASH.test(path) ? "--.*" : "\\/\\/.*|\\/\\*.*?(?:\\*\\/|$)|<!--.*?(?:-->|$)|^\\s*\\*(?:\\s.*|\\/)?$";
  const re = new RegExp(`(${comment})|("(?:[^"\\\\]|\\\\.)*"?|'(?:[^'\\\\]|\\\\.)*'?|\`(?:[^\`\\\\]|\\\\.)*\`?)|(\\b\\d[\\w.]*)|([A-Za-z_$][\\w$]*)`, "g");
  const out = [];
  const push = (kind, s) => { if (!s) return; const last = out[out.length - 1]; if (last && last[0] === kind) last[1] += s; else out.push([kind, s]); };
  let at = 0;
  for (const m of row.matchAll(re)) {
    push("", row.slice(at, m.index));
    at = m.index + m[0].length;
    push(m[1] ? "comment" : m[2] ? "string" : m[3] ? "number" : KEYWORDS.has(m[4]) ? "keyword" : row[at] === "(" ? "call" : "", m[0]);
  }
  push("", row.slice(at));
  return out;
}
