import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileCheck2,
  FileText,
  FolderOpen,
  Search,
  XCircle,
} from "lucide-react";
import { migrate } from "./native";
import {
  api,
  leaveVault,
  notify,
  refresh,
  switchVault,
  t,
  useShell,
} from "./store";

type ReportTab = "errors" | "warnings" | "converted" | "copied";

export function ImportReport() {
  const { importReport: report } = useShell();
  const defaultTab: ReportTab = !report
    ? "converted"
    : report.errors.length > 0
      ? "errors"
      : report.warnings.length > 0
        ? "warnings"
        : report.converted.length > 0
          ? "converted"
          : "copied";
  const [tab, setTab] = useState<ReportTab>(defaultTab);
  const [filter, setFilter] = useState("");

  const normalized = filter.trim().toLowerCase();

  const visibleErrors = useMemo(() => {
    if (!report) {
      return [];
    }
    if (!normalized) {
      return report.errors;
    }
    return report.errors.filter(
      (item) =>
        item.file.toLowerCase().includes(normalized) ||
        item.reason.toLowerCase().includes(normalized),
    );
  }, [report, normalized]);

  const visibleWarnings = useMemo(() => {
    if (!report) {
      return [];
    }
    if (!normalized) {
      return report.warnings;
    }
    return report.warnings.filter(
      (item) =>
        item.file.toLowerCase().includes(normalized) ||
        item.target.toLowerCase().includes(normalized),
    );
  }, [report, normalized]);

  const visibleConverted = useMemo(() => {
    if (!report) {
      return [];
    }
    if (!normalized) {
      return report.converted;
    }
    return report.converted.filter((item) =>
      item.toLowerCase().includes(normalized),
    );
  }, [report, normalized]);

  const visibleCopied = useMemo(() => {
    if (!report) {
      return [];
    }
    if (!normalized) {
      return report.copied;
    }
    return report.copied.filter((item) =>
      item.toLowerCase().includes(normalized),
    );
  }, [report, normalized]);

  if (!report) {
    return null;
  }

  const failed = report.status === "failed";
  const hasWarnings = report.warnings.length > 0;
  const statusKind = failed ? "failed" : hasWarnings ? "warning" : "success";
  const StatusIcon = failed
    ? XCircle
    : hasWarnings
      ? AlertTriangle
      : CheckCircle2;

  const heading = failed
    ? t("Vault import failed", "تبدیل دفترچه ناموفق بود")
    : hasWarnings
      ? t("Vault imported with warnings", "دفترچه با چند هشدار تبدیل شد")
      : t("Vault imported successfully", "دفترچه با موفقیت تبدیل شد");

  const summary = failed
    ? t(
        "No files were kept in the destination folder. Review the errors below and try again.",
        "فایلی در پوشهٔ مقصد باقی نماند. خطاهای زیر را بررسی کنید و دوباره تلاش کنید.",
      )
    : t(
        "Your Spark vault is ready inside the selected destination folder. The original Markdown folder was left unchanged.",
        "دفترچهٔ اسپارک شما مستقیماً در پوشهٔ مقصد ساخته شد. پوشهٔ مارک‌داون اصلی دست‌نخورده باقی ماند.",
      );

  const metadataChips = report.metadata
    ? [
        report.metadata.history && t("Revision history", "تاریخچهٔ نسخه‌ها"),
        report.metadata.bookmarks && t("Bookmarks", "نشان‌ها"),
        report.metadata.layout && t("Workspace layout", "چیدمان فضای کار"),
        report.metadata.workspace &&
          t("Comments & study data", "دیدگاه‌ها و داده‌های مرور"),
      ].filter(Boolean)
    : [];

  const tabs: { id: ReportTab; label: string; count: number }[] = [
    {
      id: "errors",
      label: t("Errors", "خطاها"),
      count: report.errors.length,
    },
    {
      id: "warnings",
      label: t("Warnings", "هشدارها"),
      count: report.warnings.length,
    },
    {
      id: "converted",
      label: t("Converted notes", "یادداشت‌های تبدیل‌شده"),
      count: report.converted.length,
    },
    {
      id: "copied",
      label: t("Copied files", "فایل‌های کپی‌شده"),
      count: report.copied.length,
    },
  ];

  async function openConverted() {
    const destination = report.destination;
    refresh({ importReport: undefined });
    await switchVault(destination).catch(notify);
  }

  async function retryImport() {
    const source = report.source;
    refresh({ importReport: undefined });
    await migrate(source || "").catch(notify);
  }

  async function backToVaults() {
    refresh({ importReport: undefined });
    await leaveVault().catch(notify);
  }

  return (
    <div className="import-report column">
      <div className="import-report-scroll grow">
        <section className="import-report-body">
          <div className={"import-status-header " + statusKind}>
            <span className="import-status-icon" aria-hidden="true">
              <StatusIcon />
            </span>
            <div className="grow">
              <h1>{heading}</h1>
              <p>{summary}</p>
            </div>
          </div>

          <div className="import-paths">
            {report.source && (
              <div className="import-path-row">
                <span className="import-path-label">{t("Source", "مبدأ")}</span>
                <code className="truncate grow" dir="ltr" title={report.source}>
                  {report.source}
                </code>
              </div>
            )}
            {report.destination && (
              <div className="import-path-row">
                <span className="import-path-label">
                  {t("Destination", "مقصد")}
                </span>
                <code
                  className="truncate grow"
                  dir="ltr"
                  title={report.destination}
                >
                  {report.destination}
                </code>
                {!failed && (
                  <button
                    type="button"
                    className="outline import-reveal-btn"
                    onClick={() =>
                      api.revealVault(report.destination).catch(notify)
                    }
                  >
                    <FolderOpen />
                    {t("Show in folder", "نمایش در پوشه")}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="import-stats">
            <div className="import-stat success">
              <strong>{report.converted.length}</strong>
              <span>{t("Converted notes", "یادداشت تبدیل‌شده")}</span>
            </div>
            <div className="import-stat">
              <strong>{report.copied.length}</strong>
              <span>{t("Copied files", "فایل کپی‌شده")}</span>
            </div>
            <div
              className={
                "import-stat" + (report.warnings.length ? " warning" : "")
              }
            >
              <strong>{report.warnings.length}</strong>
              <span>{t("Warnings", "هشدار")}</span>
            </div>
            <div
              className={
                "import-stat" + (report.errors.length ? " danger" : "")
              }
            >
              <strong>{report.errors.length}</strong>
              <span>{t("Errors", "خطا")}</span>
            </div>
          </div>

          {!failed && metadataChips.length > 0 && (
            <div className="import-metadata">
              <span className="import-metadata-label">
                {t("Migrated data:", "داده‌های منتقل‌شده:")}
              </span>
              {metadataChips.map((chip) => (
                <span key={String(chip)} className="import-chip">
                  {chip}
                </span>
              ))}
            </div>
          )}

          <div className="import-details">
            <div className="row import-tabs-bar">
              <div className="row import-tabs" role="tablist">
                {tabs.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === item.id}
                    className={
                      "import-tab" + (tab === item.id ? " selected" : "")
                    }
                    onClick={() => setTab(item.id)}
                  >
                    <span>{item.label}</span>
                    <span className="import-tab-count">{item.count}</span>
                  </button>
                ))}
              </div>
              <label className="vault-hub-search import-filter">
                <Search aria-hidden="true" />
                <input
                  value={filter}
                  placeholder={t("Filter items…", "فیلتر موارد…")}
                  onChange={(event) => setFilter(event.target.value)}
                />
              </label>
            </div>

            <div className="import-items" role="tabpanel">
              {tab === "errors" &&
                (visibleErrors.length > 0 ? (
                  visibleErrors.map((item, index) => (
                    <div
                      key={item.file + ":" + index}
                      className="import-item error"
                    >
                      <XCircle aria-hidden="true" />
                      <div className="grow">
                        {item.file && <strong dir="auto">{item.file}</strong>}
                        <span>{item.reason}</span>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="import-empty">
                    {t("No errors reported.", "خطایی گزارش نشد.")}
                  </div>
                ))}

              {tab === "warnings" &&
                (visibleWarnings.length > 0 ? (
                  visibleWarnings.map((item, index) => (
                    <div
                      key={item.file + ":" + item.target + ":" + index}
                      className="import-item warning"
                    >
                      <AlertTriangle aria-hidden="true" />
                      <div className="grow">
                        <strong dir="auto">
                          {item.file} → {item.target}
                        </strong>
                        <span>
                          {item.kind === "ambiguous"
                            ? t(
                                "Multiple notes match this link; link kept as-is.",
                                "چند یادداشت با این پیوند هم‌نام هستند؛ پیوند بدون تغییر حفظ شد.",
                              )
                            : t(
                                "Target note or file was not found; link kept as-is.",
                                "مقصد این پیوند پیدا نشد؛ پیوند بدون تغییر حفظ شد.",
                              )}
                        </span>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="import-empty">
                    {t("No warnings reported.", "هشداری گزارش نشد.")}
                  </div>
                ))}

              {tab === "converted" &&
                (visibleConverted.length > 0 ? (
                  visibleConverted.map((file) => (
                    <div key={file} className="import-item success">
                      <FileCheck2 aria-hidden="true" />
                      <span className="truncate grow" dir="auto">
                        {file}
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="import-empty">
                    {t(
                      "No Markdown notes were converted.",
                      "یادداشت مارک‌داونی تبدیل نشد.",
                    )}
                  </div>
                ))}

              {tab === "copied" &&
                (visibleCopied.length > 0 ? (
                  visibleCopied.map((file) => (
                    <div key={file} className="import-item">
                      <FileText aria-hidden="true" />
                      <span className="truncate grow" dir="auto">
                        {file}
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="import-empty">
                    {t("No additional files copied.", "فایل جانبی کپی نشد.")}
                  </div>
                ))}
            </div>
          </div>

          <div className="row import-actions">
            {failed ? (
              <>
                <button type="button" className="primary" onClick={retryImport}>
                  {t("Try again", "تلاش دوباره")}
                </button>
                <button
                  type="button"
                  className="outline"
                  onClick={backToVaults}
                >
                  {t("Back to vaults", "بازگشت به دفترچه‌ها")}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="primary"
                  onClick={openConverted}
                >
                  {t("Open Spark vault", "باز کردن دفترچهٔ اسپارک")}
                  <ArrowRight />
                </button>
                <button
                  type="button"
                  className="outline"
                  onClick={backToVaults}
                >
                  {t("Back to vaults", "بازگشت به دفترچه‌ها")}
                </button>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
