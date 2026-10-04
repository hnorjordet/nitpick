import { processSegmentTags } from "../../tagUtils";
import { FlaggedWord } from "./TriageWindow";
import { Violation } from "./SpellcheckPanel";

/**
 * Self-contained, memoQ-style HTML QA report.
 *
 * Layout: header → details → summary (clickable badges per category/type) →
 * filters → grouped issue tables with the offending text highlighted.
 * Issues the translator has reviewed and ignored (false positives) are kept in
 * the report but hidden by default so a PM can still reveal them.
 */

export const VIOLATION_LABELS: Record<string, string> = {
  dnt_translated: "DNT translated",
  missing_required: "Missing term",
  forbidden_found: "Forbidden term",
  rule_violation: "Rule violation",
  number_mismatch: "Number mismatch",
  placeholder_mismatch: "Placeholder mismatch",
  unpaired_symbol: "Unpaired symbol",
  untranslated: "Untranslated",
  source_equals_target: "Source = Target",
  inconsistent_source: "Inconsistent (same source)",
  inconsistent_target: "Inconsistent (same target)",
  tag_mismatch: "Tag mismatch",
  url_email_mismatch: "URL/Email mismatch",
  alphanumeric_mismatch: "Alphanumeric mismatch",
  double_blanks: "Double blanks",
  repeated_words: "Repeated words",
  uppercase_mismatch: "UPPERCASE mismatch",
  camelcase_mismatch: "CamelCase mismatch",
  punctuation_mismatch: "Punctuation mismatch",
  double_punctuation: "Double punctuation",
  quotation_mark_style: "Quotation mark style",
  segment_length_ratio: "Segment length ratio",
};

const CATEGORY_LABELS: Record<string, string> = {
  spelling: "Spelling",
  termlist: "Termlist",
  checklist: "Checklist",
  number: "Numbers & symbols",
  qa: "QA checks",
};
const CATEGORY_ORDER = ["termlist", "checklist", "number", "qa", "spelling"];

const ERROR_TYPES = new Set([
  "dnt_translated",
  "forbidden_found",
  "missing_required",
  "number_mismatch",
  "placeholder_mismatch",
  "tag_mismatch",
  "untranslated",
]);
const INFO_TYPES = new Set([
  "double_blanks",
  "repeated_words",
  "uppercase_mismatch",
  "camelcase_mismatch",
  "url_email_mismatch",
  "alphanumeric_mismatch",
  "quotation_mark_style",
  "punctuation_mismatch",
  "double_punctuation",
]);

function severityOf(type: string): "error" | "warning" | "info" {
  if (type === "spelling") return "warning";
  if (ERROR_TYPES.has(type)) return "error";
  if (INFO_TYPES.has(type)) return "info";
  return "warning";
}

const esc = (s: unknown): string =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type Needle = string | RegExp;

/** Build a global regex for a needle; literal text is matched case-insensitively,
 *  and strings that fail to match literally are retried as a regex (checklist rules). */
function toRegexes(needle: Needle, text: string): RegExp[] {
  if (needle instanceof RegExp) return [needle];
  if (!needle) return [];
  const literal = new RegExp(escRe(needle), "gi");
  if (literal.test(text)) return [new RegExp(escRe(needle), "gi")];
  try {
    return [new RegExp(needle, "gi")];
  } catch {
    return [];
  }
}

/** Short label for an XLIFF tag, e.g. <bpt id="1" rid="3"> → "bpt 1 r3". Null if not an id-bearing XML tag. */
function shortTagLabel(original: string): string | null {
  const m = /^<(\/?)(\w+)([^>]*)>/.exec(original);
  if (!m) return null;
  const id = /\bid="([^"]*)"/.exec(m[3]);
  const rid = /\brid="([^"]*)"/.exec(m[3]);
  if (!id) return `${m[1]}${m[2]}`;
  return `${m[1]}${m[2]} ${id[1]}${rid ? " r" + rid[1] : ""}`;
}

/** A tag chip carrying both forms; the report's toggle switches between them. */
function tagChip(original: string, short: string, cls = ""): string {
  return `<span class="tag ${cls}"><span class="t-short">${esc(short)}</span><span class="t-full">${esc(original)}</span></span>`;
}

/** Render segment text as HTML: inline tags become chips, needles get <mark>. */
function renderText(raw: string, needles: Needle[]): string {
  if (!raw) return `<span class="empty">(empty)</span>`;
  const parts = processSegmentTags(raw).displayParts;
  return parts
    .map((p) => {
      if (p.type === "tag") {
        return tagChip(p.original, (p.tagType === "close" ? "/" : "") + p.number, p.tagType === "close" ? "tag-close" : "");
      }
      return markText(p.content, needles);
    })
    .join("");
}

/** Items in `a` that have no counterpart in `b` (multiset difference). */
function multisetDiff(a: string[], b: string[]): string[] {
  const counts = new Map<string, number>();
  for (const x of b) counts.set(x, (counts.get(x) ?? 0) + 1);
  const out: string[] = [];
  for (const x of a) {
    const c = counts.get(x) ?? 0;
    if (c > 0) counts.set(x, c - 1);
    else out.push(x);
  }
  return out;
}

function tagDiffHtml(label: string, tags: string[]): string {
  if (tags.length === 0) return "";
  return `<div class="tagdiff"><span class="tagdiff-lbl">${esc(label)}</span>${tags
    .map((t) => tagChip(t, shortTagLabel(t) ?? t, "tag-bad"))
    .join(" ")}</div>`;
}

function markText(text: string, needles: Needle[]): string {
  const ranges: [number, number][] = [];
  for (const n of needles) {
    for (const re of toRegexes(n, text)) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      let guard = 0;
      while ((m = re.exec(text)) !== null && guard++ < 200) {
        if (m[0].length === 0) {
          re.lastIndex++;
          continue;
        }
        ranges.push([m.index, m.index + m[0].length]);
      }
    }
  }
  if (ranges.length === 0) return esc(text);
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: [number, number][] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  let out = "";
  let pos = 0;
  for (const [s, e] of merged) {
    out += esc(text.slice(pos, s));
    const hit = text.slice(s, e);
    out += /^\s+$/.test(hit)
      ? `<mark class="ws" title="${hit.length} whitespace characters">${"·".repeat(hit.length)}</mark>`
      : `<mark>${esc(hit)}</mark>`;
    pos = e;
  }
  return out + esc(text.slice(pos));
}

const splitList = (s: string | null | undefined): string[] =>
  !s || s === "(none)" ? [] : s.split(", ").map((x) => x.trim()).filter(Boolean);

/** Case-sensitive, standalone-token needles (so "UP" does not match inside "GROUP"). */
const wholeWords = (items: string[]): RegExp[] =>
  items.map((w) => new RegExp(`(?<![\\w])${escRe(w)}(?![\\w])`, "g"));

/** Decide what to highlight in source / target for each violation type. */
function needlesFor(v: Violation): { src: Needle[]; tgt: Needle[] } {
  const st = v.source_term ?? "";
  const tt = v.target_term ?? "";
  switch (v.violation_type) {
    case "dnt_translated":
    case "missing_required":
      return { src: [st], tgt: [] };
    case "forbidden_found":
      return { src: [], tgt: [st] };
    case "rule_violation":
      return { src: [st], tgt: [st] };
    case "number_mismatch":
    case "placeholder_mismatch":
    case "url_email_mismatch":
    case "alphanumeric_mismatch":
      return { src: wholeWords(splitList(st)), tgt: wholeWords(splitList(tt)) };
    case "uppercase_mismatch":
      return { src: wholeWords(splitList(st)), tgt: [] };
    case "camelcase_mismatch":
      return { src: wholeWords(splitList(st)), tgt: wholeWords(splitList(tt)) };
    case "repeated_words":
      return st ? { src: [], tgt: [new RegExp(`${escRe(st)}\\s+${escRe(st)}`, "gi")] } : { src: [], tgt: [] };
    case "double_blanks":
      return { src: [], tgt: [/[  ]{2,}/g] };
    case "double_punctuation":
      return { src: [], tgt: tt ? [tt] : [] };
    case "quotation_mark_style":
      return { src: [], tgt: [/["']/g] };
    default:
      return { src: [], tgt: [] };
  }
}

interface ReportIssue {
  id: number;
  cat: string;
  type: string;
  typeLabel: string;
  sev: "error" | "warning" | "info";
  seg: string;
  file: string;
  match: string;
  desc: string;
  src: string;
  tgt: string;
  /** Extra HTML under source/target (tag diffs). */
  srcExtra?: string;
  tgtExtra?: string;
  ignored: boolean;
}

/** Embed JSON safely inside a <script> element. */
const safeJson = (o: unknown): string =>
  JSON.stringify(o)
    .replace(/</g, "\\u003c")
    .replace(new RegExp("\u2028", "g"), "\\u2028")
    .replace(new RegExp("\u2029", "g"), "\\u2029");

export interface HtmlReportOptions {
  filePath: string;
  spellErrors: FlaggedWord[];
  violations: Violation[];
  /** Violations the translator reviewed and dismissed as false positives. */
  isIgnored?: (v: Violation) => boolean;
  /** Same, for flagged spelling words. */
  isSpellIgnored?: (fw: FlaggedWord) => boolean;
  appVersion?: string;
}

export function buildHtmlReport(opts: HtmlReportOptions): string {
  const { filePath, spellErrors, violations, isIgnored, isSpellIgnored, appVersion } = opts;
  const fileName = filePath.split(/[\\/]/).pop() ?? filePath;
  const generated = new Date().toLocaleString();

  const issues: ReportIssue[] = [];
  let id = 0;

  for (const v of violations) {
    const { src, tgt } = needlesFor(v);
    const type = v.violation_type;
    const m = v.match_percent;
    const issue: ReportIssue = {
      id: id++,
      cat: v.check_source ?? "qa",
      type,
      typeLabel: VIOLATION_LABELS[type] ?? type.replace(/_/g, " "),
      sev: severityOf(type),
      seg: String(v.segment_id ?? ""),
      file: v.file_name ?? "",
      match: m === null || m === undefined || m === "" ? "" : `${m}%`,
      desc: v.description ?? "",
      src: renderText(v.source_text ?? "", src),
      tgt: renderText(v.target_text ?? "", tgt),
      ignored: isIgnored ? isIgnored(v) : false,
    };
    if (type === "tag_mismatch") {
      const srcTags = splitList(v.source_term);
      const tgtTags = splitList(v.target_term);
      issue.srcExtra = tagDiffHtml("Missing in target:", multisetDiff(srcTags, tgtTags));
      issue.tgtExtra = tagDiffHtml("Extra in target:", multisetDiff(tgtTags, srcTags));
    }
    issues.push(issue);
  }

  for (const fw of spellErrors) {
    issues.push({
      id: id++,
      cat: "spelling",
      type: "spelling",
      typeLabel: "Misspelled word",
      sev: "warning",
      seg: fw.segment_ids.join(", "),
      file: fileName,
      match: "",
      desc: `Flagged ${fw.count}×`,
      src: `<mark>${esc(fw.word)}</mark>`,
      tgt: "",
      ignored: isSpellIgnored ? isSpellIgnored(fw) : false,
    });
  }

  const cats = CATEGORY_ORDER.filter((c) => issues.some((i) => i.cat === c));
  const data = {
    fileName,
    generated,
    appVersion: appVersion ?? "",
    categories: cats.map((c) => ({ key: c, label: CATEGORY_LABELS[c] ?? c })),
    issues,
  };

  return TEMPLATE.replace("__TITLE__", () => esc(fileName)).replace("__DATA__", () => safeJson(data));
}

const TEMPLATE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Nitpick QA report — __TITLE__</title>
<style>
:root {
  --bg: #f4f5f8; --card: #fff; --ink: #1d2433; --muted: #6b7385; --line: #e4e7ee;
  --brand: #2f3a56; --brand-ink: #fff;
  --err: #d6343b; --err-bg: #fdecee; --warn: #c77700; --warn-bg: #fff5e0; --info: #2b6cb0; --info-bg: #e8f1fb;
  --ok: #1f8f4e; --mark: #ffe066;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink);
  font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
header.top { background: var(--brand); color: var(--brand-ink); padding: 14px 32px; display: flex; align-items: baseline; gap: 16px; flex-wrap: wrap; }
header.top h1 { margin: 0; font-size: 18px; font-weight: 600; }
header.top .sub { opacity: .75; font-size: 12px; }
main { max-width: 1400px; margin: 0 auto; padding: 20px 32px 60px; }
.panel { background: var(--card); border: 1px solid var(--line); border-radius: 10px; margin-bottom: 16px; overflow: hidden; }
.panel > .ph { padding: 10px 16px; font-weight: 600; cursor: pointer; display: flex; align-items: center; gap: 8px; user-select: none; }
.panel > .ph::before { content: "▾"; color: var(--muted); font-size: 11px; transition: transform .15s; }
.panel.closed > .ph::before { transform: rotate(-90deg); }
.panel.closed > .pb { display: none; }
.pb { padding: 4px 16px 16px; border-top: 1px solid var(--line); }
dl.details { display: grid; grid-template-columns: 160px 1fr; gap: 6px 16px; margin: 12px 0 0; }
dl.details dt { color: var(--muted); } dl.details dd { margin: 0; word-break: break-word; }
.cards { display: flex; gap: 12px; flex-wrap: wrap; padding-top: 14px; }
.card { background: var(--bg); border-radius: 8px; padding: 10px 18px; min-width: 130px; }
.card .num { font-size: 26px; font-weight: 700; line-height: 1.1; }
.card .lbl { color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: .4px; }
.card.ok .num { color: var(--ok); } .card.err .num { color: var(--err); } .card.warn .num { color: var(--warn); }
.cat-block { margin-top: 14px; }
.cat-head { display: flex; align-items: center; gap: 10px; padding: 6px 0; border-bottom: 1px solid var(--line); font-weight: 600; cursor: pointer; }
.type-row { display: flex; align-items: center; gap: 10px; padding: 5px 0 5px 22px; cursor: pointer; border-bottom: 1px solid var(--line); }
.type-row:hover, .cat-head:hover { background: #f8f9fc; }
.badge { display: inline-block; min-width: 30px; text-align: center; padding: 1px 8px; border-radius: 10px; font-size: 11px; font-weight: 700; color: #fff; }
.b-error { background: var(--err); } .b-warning { background: var(--warn); } .b-info { background: var(--info); }
.b-muted { background: #9aa3b5; }
.hidden-note { margin-top: 12px; padding: 8px 12px; background: var(--info-bg); border-radius: 8px; color: #234; }
.hidden-note a { color: var(--info); cursor: pointer; text-decoration: underline; }
.filters { display: flex; gap: 12px; flex-wrap: wrap; align-items: end; padding-top: 12px; }
.filters label { display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: .3px; }
.filters select, .filters input[type=search] { font: inherit; padding: 6px 8px; border: 1px solid var(--line); border-radius: 6px; background: #fff; min-width: 170px; color: var(--ink); }
.filters .chk { flex-direction: row; align-items: center; gap: 6px; text-transform: none; font-size: 13px; color: var(--ink); padding-bottom: 6px; }
.filters button { font: inherit; padding: 6px 12px; border: 1px solid var(--line); border-radius: 6px; background: #fff; cursor: pointer; }
.group { margin-bottom: 18px; }
.group > h2 { margin: 0; padding: 10px 16px; background: var(--brand); color: #fff; font-size: 14px; border-radius: 10px 10px 0 0; display: flex; gap: 10px; align-items: center; cursor: pointer; }
.group > h2 .sub { opacity: .7; font-weight: 400; font-size: 12px; }
.group.closed > .gb { display: none; }
.gb { background: var(--card); border: 1px solid var(--line); border-top: 0; border-radius: 0 0 10px 10px; overflow-x: auto; }
table { width: 100%; min-width: 900px; border-collapse: collapse; table-layout: fixed; }
thead th { position: sticky; top: 0; z-index: 2; background: #eef0f5; text-align: left; padding: 7px 10px; font-size: 11px; text-transform: uppercase; letter-spacing: .4px; color: var(--muted); border-bottom: 1px solid var(--line); }
td { padding: 8px 10px; vertical-align: top; border-bottom: 1px solid var(--line); word-break: break-word; }
tr.issue { border-left: 4px solid transparent; }
tr.sev-error td:first-child { box-shadow: inset 4px 0 0 var(--err); }
tr.sev-warning td:first-child { box-shadow: inset 4px 0 0 var(--warn); }
tr.sev-info td:first-child { box-shadow: inset 4px 0 0 var(--info); }
tr.issue.ignored { opacity: .6; background: repeating-linear-gradient(135deg, #fafafa, #fafafa 8px, #f3f3f6 8px, #f3f3f6 16px); }
tr.flash td { animation: flash 1.6s ease-out; }
@keyframes flash { from { background: #fff3b0; } to { background: transparent; } }
.c-type { width: 190px; } .c-seg { width: 64px; } .c-file { width: 150px; } .c-match { width: 62px; text-align: right; }
.pill { display: inline-block; padding: 1px 8px; border-radius: 10px; font-size: 11px; font-weight: 600; }
.p-error { background: var(--err-bg); color: var(--err); } .p-warning { background: var(--warn-bg); color: var(--warn); } .p-info { background: var(--info-bg); color: var(--info); }
.reviewed { display: inline-block; margin-top: 4px; font-size: 11px; color: var(--muted); border: 1px solid var(--line); border-radius: 10px; padding: 0 7px; background: #fff; }
.desc { color: var(--muted); font-size: 12px; margin-top: 3px; }
mark { background: var(--mark); color: inherit; border-radius: 3px; padding: 0 1px; box-shadow: 0 0 0 1px #e6bf00 inset; }
mark.ws { background: #ffd0d0; box-shadow: 0 0 0 1px #e08080 inset; color: #a33; }
.tag { display: inline-block; white-space: nowrap; background: #dfe3ec; color: #4a5368; border-radius: 4px; padding: 0 5px; margin: 0 1px; font-size: 11px; font-weight: 600; vertical-align: 1px; }
.tag-close { background: #cfd5e3; }
.tag .t-full { display: none; font-family: ui-monospace, Menlo, Consolas, monospace; font-weight: 400; }
body.full-tags .tag { white-space: normal; word-break: break-all; }
body.full-tags .tag .t-full { display: inline; }
body.full-tags .tag .t-short { display: none; }
.tag.tag-bad { background: var(--err-bg); color: var(--err); box-shadow: 0 0 0 1px #f0b3b7 inset; }
.tagdiff { margin-top: 6px; line-height: 2; }
.tagdiff-lbl { font-size: 11px; color: var(--muted); margin-right: 6px; }
.tagtoggle { margin-left: auto; font: inherit; font-size: 12px; padding: 4px 10px; border-radius: 6px; border: 1px solid rgba(255,255,255,.4); background: transparent; color: #fff; cursor: pointer; }
.tagtoggle:hover { background: rgba(255,255,255,.12); }
.empty { color: var(--muted); font-style: italic; }
.none { padding: 30px; text-align: center; color: var(--ok); font-weight: 600; font-size: 15px; }
.nomatch { padding: 24px; text-align: center; color: var(--muted); }
footer { text-align: center; color: var(--muted); font-size: 11px; margin-top: 30px; }
@media print {
  header.top, .filters, .hidden-note a { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .panel.filters-panel { display: none; }
  thead th { position: static; }
  .group.closed > .gb, .panel.closed > .pb { display: block; }
}
</style>
</head>
<body>
<header class="top">
  <h1>Nitpick QA report</h1>
  <span class="sub" id="top-sub"></span>
  <button type="button" class="tagtoggle" id="tag-toggle" title="Switch inline tags between short numbers and full tag text"></button>
</header>
<main>
  <section class="panel" id="details-panel">
    <div class="ph">Details</div>
    <div class="pb"><dl class="details" id="details"></dl></div>
  </section>
  <section class="panel" id="summary-panel">
    <div class="ph">Issues found by type</div>
    <div class="pb" id="summary"></div>
  </section>
  <section class="panel filters-panel" id="filter-panel">
    <div class="ph">Filters</div>
    <div class="pb"><div class="filters" id="filters"></div></div>
  </section>
  <div id="groups"></div>
  <footer id="foot"></footer>
</main>
<script id="report-data" type="application/json">__DATA__</script>
<script>
(function () {
  var D = JSON.parse(document.getElementById("report-data").textContent);
  var I = D.issues;
  var state = { cat: "", type: "", file: "", sev: "", q: "", showIgnored: false };

  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function plain(h) { var d = document.createElement("div"); d.innerHTML = h; return d.textContent || ""; }

  var active = I.filter(function (i) { return !i.ignored; });
  var ignored = I.filter(function (i) { return i.ignored; });
  var files = Array.from(new Set(I.map(function (i) { return i.file; }).filter(Boolean))).sort();
  var showFile = files.length > 1;
  var types = {};
  I.forEach(function (i) { types[i.type] = i.typeLabel; });
  var catLabel = {}; D.categories.forEach(function (c) { catLabel[c.key] = c.label; });

  document.getElementById("top-sub").textContent = D.fileName + "  ·  " + D.generated;

  // Tag display toggle (short numbers <-> full tag text)
  var tagBtn = document.getElementById("tag-toggle");
  function syncTagBtn() { tagBtn.textContent = "Tags: " + (document.body.classList.contains("full-tags") ? "full text" : "short"); }
  tagBtn.addEventListener("click", function () { document.body.classList.toggle("full-tags"); syncTagBtn(); });
  syncTagBtn();

  // Panels collapse
  Array.prototype.forEach.call(document.querySelectorAll(".panel > .ph"), function (h) {
    h.addEventListener("click", function () { h.parentNode.classList.toggle("closed"); });
  });

  // ── Details ──────────────────────────────────────────────────────────────
  var det = document.getElementById("details");
  [["File", D.fileName], ["Generated", D.generated],
   ["Files with issues", files.length || "0"],
   ["Open issues", active.length],
   ["Reviewed (false positives)", ignored.length]
  ].concat(D.appVersion ? [["Nitpick version", D.appVersion]] : []).forEach(function (r) {
    det.appendChild(el("dt", null, esc(r[0]) + ":"));
    det.appendChild(el("dd", null, esc(r[1])));
  });

  // ── Summary ──────────────────────────────────────────────────────────────
  function renderSummary() {
    var s = document.getElementById("summary");
    s.innerHTML = "";
    var cards = el("div", "cards");
    var errs = active.filter(function (i) { return i.sev === "error"; }).length;
    var others = active.length - errs;
    cards.appendChild(el("div", "card " + (active.length ? "" : "ok"), '<div class="num">' + active.length + '</div><div class="lbl">Open issues</div>'));
    cards.appendChild(el("div", "card " + (errs ? "err" : "ok"), '<div class="num">' + errs + '</div><div class="lbl">Errors</div>'));
    cards.appendChild(el("div", "card " + (others ? "warn" : "ok"), '<div class="num">' + others + '</div><div class="lbl">Warnings / notes</div>'));
    if (ignored.length) cards.appendChild(el("div", "card", '<div class="num" style="color:var(--muted)">' + ignored.length + '</div><div class="lbl">Reviewed, no action</div>'));
    s.appendChild(cards);

    D.categories.forEach(function (c) {
      var items = active.filter(function (i) { return i.cat === c.key; });
      var ign = ignored.filter(function (i) { return i.cat === c.key; });
      if (!items.length && !ign.length) return;
      var block = el("div", "cat-block");
      var head = el("div", "cat-head", '<span class="badge ' + (items.length ? "b-warning" : "b-muted") + '">' + items.length + "</span><span>" + esc(c.label) + "</span>");
      head.addEventListener("click", function () { goTo("group-" + c.key); });
      block.appendChild(head);
      var byType = {};
      I.filter(function (i) { return i.cat === c.key; }).forEach(function (i) {
        var t = byType[i.type] || (byType[i.type] = { label: i.typeLabel, sev: i.sev, open: 0, ign: 0 });
        if (i.ignored) t.ign++; else t.open++;
      });
      Object.keys(byType).forEach(function (k) {
        var t = byType[k];
        var row = el("div", "type-row", '<span class="badge ' + (t.open ? "b-" + t.sev : "b-muted") + '">' + t.open + "</span><span>" + esc(t.label) + "</span>" +
          (t.ign ? '<span class="reviewed">+' + t.ign + " reviewed</span>" : ""));
        row.addEventListener("click", function () { state.cat = c.key; state.type = k; syncFilterUI(); render(); goTo("group-" + c.key); });
        block.appendChild(row);
      });
      s.appendChild(block);
    });

    if (!I.length) s.appendChild(el("div", "none", "✓ No issues found — QA check passed."));
    if (ignored.length) {
      var note = el("div", "hidden-note", ignored.length + " item" + (ignored.length === 1 ? "" : "s") + " reviewed and judged to be false positives (no action needed) " +
        (state.showIgnored ? "are shown below. " : "are hidden below. ") );
      var a = el("a", null, state.showIgnored ? "Hide them" : "Show them");
      a.addEventListener("click", function () { state.showIgnored = !state.showIgnored; syncFilterUI(); render(); });
      note.appendChild(a);
      s.appendChild(note);
    }
  }

  // ── Filters ──────────────────────────────────────────────────────────────
  var F = document.getElementById("filters");
  function opt(v, l) { return '<option value="' + esc(v) + '">' + esc(l) + "</option>"; }
  F.innerHTML =
    '<label>Category<select id="f-cat">' + opt("", "All") + D.categories.map(function (c) { return opt(c.key, c.label); }).join("") + "</select></label>" +
    '<label>Type<select id="f-type">' + opt("", "All") + Object.keys(types).sort().map(function (k) { return opt(k, types[k]); }).join("") + "</select></label>" +
    '<label>Severity<select id="f-sev">' + opt("", "All") + opt("error", "Errors") + opt("warning", "Warnings") + opt("info", "Notes") + "</select></label>" +
    (files.length > 1 ? '<label>File<select id="f-file">' + opt("", "All") + files.map(function (f) { return opt(f, f); }).join("") + "</select></label>" : "") +
    '<label>Search<input type="search" id="f-q" placeholder="Source, target, description…"></label>' +
    (ignored.length ? '<label class="chk"><input type="checkbox" id="f-ign"> Show reviewed false positives (' + ignored.length + ")</label>" : "") +
    '<button type="button" id="f-reset">Reset</button>';

  function $(id) { return document.getElementById(id); }
  function syncFilterUI() {
    $("f-cat").value = state.cat; $("f-type").value = state.type; $("f-sev").value = state.sev; $("f-q").value = state.q;
    if ($("f-file")) $("f-file").value = state.file;
    if ($("f-ign")) $("f-ign").checked = state.showIgnored;
  }
  function bind(id, key, ev, get) {
    var e = $(id); if (!e) return;
    e.addEventListener(ev, function () { state[key] = get(e); render(); });
  }
  bind("f-cat", "cat", "change", function (e) { return e.value; });
  bind("f-type", "type", "change", function (e) { return e.value; });
  bind("f-sev", "sev", "change", function (e) { return e.value; });
  bind("f-file", "file", "change", function (e) { return e.value; });
  bind("f-q", "q", "input", function (e) { return e.value.toLowerCase(); });
  bind("f-ign", "showIgnored", "change", function (e) { return e.checked; });
  $("f-reset").addEventListener("click", function () {
    state = { cat: "", type: "", file: "", sev: "", q: "", showIgnored: false }; syncFilterUI(); render();
  });

  // ── Groups ───────────────────────────────────────────────────────────────
  function matches(i) {
    if (i.ignored && !state.showIgnored) return false;
    if (state.cat && i.cat !== state.cat) return false;
    if (state.type && i.type !== state.type) return false;
    if (state.sev && i.sev !== state.sev) return false;
    if (state.file && i.file !== state.file) return false;
    if (state.q && (plain(i.src) + " " + plain(i.tgt) + " " + i.desc + " " + i.seg).toLowerCase().indexOf(state.q) < 0) return false;
    return true;
  }
  function render() {
    renderSummary();
    var g = $("groups");
    var open = {};
    Array.prototype.forEach.call(g.querySelectorAll(".group"), function (n) { open[n.id] = n.classList.contains("closed"); });
    g.innerHTML = "";
    var shown = 0;
    D.categories.forEach(function (c) {
      var rows = I.filter(function (i) { return i.cat === c.key && matches(i); });
      if (!rows.length) return;
      shown += rows.length;
      var grp = el("section", "group" + (open["group-" + c.key] ? " closed" : ""));
      grp.id = "group-" + c.key;
      var h = el("h2", null, esc(c.label) + ' <span class="badge b-warning">' + rows.length + "</span>");
      h.addEventListener("click", function () { grp.classList.toggle("closed"); });
      grp.appendChild(h);
      var body = el("div", "gb");
      var table = el("table");
      var spell = c.key === "spelling";
      table.innerHTML = "<thead><tr><th class=c-type>Issue</th><th class=c-seg>Seg #</th>" + (showFile ? "<th class=c-file>File</th>" : "") +
        (spell ? "" : "<th class=c-match>Match</th>") +
        "<th>" + (spell ? "Word" : "Source") + "</th>" + (spell ? "" : "<th>Target</th>") + "</tr></thead>";
      var tb = el("tbody");
      rows.forEach(function (i) {
        var tr = el("tr", "issue sev-" + i.sev + (i.ignored ? " ignored" : ""));
        tr.id = "issue-" + i.id;
        tr.innerHTML =
          '<td><span class="pill p-' + i.sev + '">' + esc(i.typeLabel) + "</span>" +
          (i.ignored ? '<br><span class="reviewed">Reviewed – false positive</span>' : "") +
          '<div class="desc">' + esc(i.desc) + "</div></td>" +
          "<td>" + esc(i.seg) + "</td>" + (showFile ? "<td>" + esc(i.file) + "</td>" : "") +
          (spell ? "" : '<td class="c-match">' + esc(i.match) + "</td>") +
          "<td>" + i.src + (i.srcExtra || "") + "</td>" + (spell ? "" : "<td>" + i.tgt + (i.tgtExtra || "") + "</td>");
        tb.appendChild(tr);
      });
      table.appendChild(tb);
      body.appendChild(table);
      grp.appendChild(body);
      g.appendChild(grp);
    });
    if (!shown) g.appendChild(el("div", "panel nomatch", I.length ? "No issues match the current filters." : ""));
  }
  function goTo(id) {
    var n = $(id); if (!n) return;
    n.classList.remove("closed");
    n.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  $("foot").textContent = "Generated by Nitpick" + (D.appVersion ? " v" + D.appVersion : "") + " · " + D.generated;
  render();
})();
</script>
</body>
</html>`;
