import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { FlaggedWord } from "./TriageWindow";
import { Violation } from "./SpellcheckPanel";
import { buildHtmlReport } from "./htmlReport";

interface Props {
  filePath: string;
  spellErrors: FlaggedWord[];
  violations: Violation[];
  /** Violations the user dismissed as false positives; kept in the HTML report but hidden by default. */
  isIgnored?: (v: Violation) => boolean;
}

const VIOLATION_LABELS: Record<string, string> = {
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
};

function buildCsvReport(filePath: string, spellErrors: FlaggedWord[], violations: Violation[]): string {
  const q = (s: string) => `"${String(s).replace(/"/g, '""')}"`;
  const fileName = filePath.split("/").pop() ?? filePath;
  const date = new Date().toLocaleString();
  const lines: string[] = [];

  lines.push("QA REPORT");
  lines.push(`File:,${q(fileName)}`);
  lines.push(`Date:,${q(date)}`);
  lines.push(`Spelling errors:,${spellErrors.length}`);
  lines.push(`Other violations:,${violations.length}`);
  lines.push("");

  if (spellErrors.length === 0 && violations.length === 0) {
    lines.push("No issues found — QA check passed.");
    return lines.join("\n");
  }

  if (spellErrors.length > 0) {
    lines.push("SPELLCHECK ERRORS");
    lines.push("Word,Count,Segment IDs");
    for (const fw of spellErrors) {
      lines.push(`${q(fw.word)},${fw.count},${q(fw.segment_ids.join(", "))}`);
    }
  }

  if (violations.length > 0) {
    if (spellErrors.length > 0) lines.push("");
    lines.push("OTHER VIOLATIONS");
    lines.push("Segment ID,File,Type,Source Term,Target Term,Description");
    for (const v of violations) {
      lines.push(
        `${q(v.segment_id)},${q(v.file_name)},${q(VIOLATION_LABELS[v.violation_type] ?? v.violation_type)},${q(v.source_term)},${q(v.target_term ?? "")},${q(v.description)}`
      );
    }
  }

  return lines.join("\n");
}

export default function ExportBar({ filePath, spellErrors, violations, isIgnored }: Props) {
  const [exporting, setExporting] = useState(false);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");

  async function exportReport(format: "csv" | "html" | "xlsx") {
    const baseName = filePath.split("/").pop()?.replace(/\.[^.]+$/, "") ?? "report";
    const ext = format === "html" ? "html" : format === "xlsx" ? "xlsx" : "csv";
    const defaultPath = `${baseName}-qa-report.${ext}`;

    const filterMap = {
      html: [{ name: "HTML", extensions: ["html"] }],
      csv: [{ name: "CSV", extensions: ["csv"] }],
      xlsx: [{ name: "Excel", extensions: ["xlsx"] }],
    };
    const path = await saveDialog({ defaultPath, filters: filterMap[format] });
    if (!path) return;

    setExporting(true);
    setResult("");
    setError("");
    try {
      if (format === "xlsx") {
        const spellPayload = JSON.stringify(
          spellErrors.map((fw) => ({
            word: fw.word,
            count: fw.count,
            segment_ids: fw.segment_ids,
          }))
        );
        const violPayload = JSON.stringify(violations);
        await invoke("sc_save_report_xlsx", {
          filePath,
          outputPath: path,
          spellErrors: spellPayload,
          violations: violPayload,
        });
      } else {
        const appVersion = await getVersion().catch(() => "");
        const content =
          format === "html"
            ? buildHtmlReport({ filePath, spellErrors, violations, isIgnored, appVersion })
            : buildCsvReport(filePath, spellErrors, violations);
        await invoke("sc_save_report", { path, content });
      }
      setResult(`Exported to ${path.split("/").pop()}`);
      setTimeout(() => setResult(""), 4000);
    } catch (e) {
      setError(String(e));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <button
        className="btn btn-secondary btn-sm"
        onClick={() => exportReport("csv")}
        disabled={exporting}
        aria-busy={exporting}
        aria-label="Export QA report as CSV"
        title="Export as CSV"
      >
        CSV
      </button>
      <button
        className="btn btn-secondary btn-sm"
        onClick={() => exportReport("html")}
        disabled={exporting}
        aria-busy={exporting}
        aria-label="Export QA report as HTML"
        title="Export as HTML report"
      >
        HTML
      </button>
      <button
        className="btn btn-secondary btn-sm"
        onClick={() => exportReport("xlsx")}
        disabled={exporting}
        aria-busy={exporting}
        aria-label="Export QA report as Excel spreadsheet"
        title="Export as Excel (.xlsx)"
      >
        {exporting ? "Exporting…" : "Excel"}
      </button>
      {result && (
        <span style={{ fontSize: 12, color: "var(--success)" }} role="status">
          {result}
        </span>
      )}
      {error && (
        <span style={{ fontSize: 12, color: "var(--danger)" }} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
