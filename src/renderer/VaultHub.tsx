import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  FileText,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Languages,
  Monitor,
  Moon,
  MoreHorizontal,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
} from "lucide-react";
import mark from "../../resources/icon.svg";
import { chooseAction, type ActionChoice } from "./menu";
import { migrate } from "./native";
import {
  api,
  ask,
  createVault,
  deleteVault,
  notify,
  refreshVaults,
  renameVault,
  settings,
  switchVault,
  t,
  useShell,
  type VaultSummary,
} from "./store";

const THEME_CYCLE = ["system", "light", "dark"] as const;

function formatRelativeDate(timestamp: number | null, persian: boolean) {
  if (!timestamp) {
    return "";
  }
  try {
    return new Intl.DateTimeFormat(persian ? "fa-IR" : "en-US", {
      month: "short",
      day: "numeric",
    }).format(new Date(timestamp));
  } catch {
    return "";
  }
}

function formatNoteCount(item: VaultSummary) {
  if (!item.exists) {
    return "";
  }
  if (item.noteCount === 0) {
    return t("Empty", "خالی");
  }
  const count = item.noteCount + (item.noteCountCapped ? "+" : "");
  if (item.noteCount === 1 && !item.noteCountCapped) {
    return t("1 note", "۱ یادداشت");
  }
  return t(count + " notes", count + " یادداشت");
}

function CreateVaultDialog({ onClose }: { onClose: () => void }) {
  const modalRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = modalRef.current;
    dialog?.showModal();
    inputRef.current?.focus();
    return () => dialog?.close();
  }, []);

  async function chooseLocation() {
    setError("");
    try {
      const folder = await api.pickParent();
      if (folder) {
        setParent(folder);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError(t("Enter a vault name.", "نام دفترچه را وارد کنید."));
      return;
    }
    if (!parent) {
      setError(
        t("Choose a location folder.", "پوشهٔ محل ذخیره را انتخاب کنید."),
      );
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const created = await createVault(trimmed, parent);
      if (created) {
        onClose();
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSubmitting(false);
    }
  }

  const previewPath =
    parent && name.trim() ? parent.replace(/\/+$/, "") + "/" + name.trim() : "";

  return (
    <dialog
      ref={modalRef}
      dir={t("ltr", "rtl")}
      className="overlay"
      aria-labelledby="create-vault-heading"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <form className="modal vault-create-modal" onSubmit={submit}>
        <h3 id="create-vault-heading">
          {t("Create new vault", "ایجاد دفترچهٔ جدید")}
        </h3>
        <label className="vault-field">
          <span>{t("Vault name", "نام دفترچه")}</span>
          <input
            ref={inputRef}
            aria-label={t("Vault name", "نام دفترچه")}
            dir="auto"
            value={name}
            placeholder={t("My Notes", "یادداشت‌های من")}
            onChange={(event) => {
              setName(event.target.value);
              setError("");
            }}
          />
        </label>
        <div className="vault-field">
          <span>{t("Location", "محل ذخیره")}</span>
          <div className="row vault-location-row">
            <span
              className={
                "vault-location-path grow truncate" + (parent ? "" : " muted")
              }
              dir="ltr"
              title={parent}
            >
              {parent || t("No folder selected", "پوشه‌ای انتخاب نشده است")}
            </span>
            <button
              type="button"
              className="outline"
              onClick={chooseLocation}
              disabled={submitting}
            >
              <FolderOpen />
              {t("Choose folder", "انتخاب پوشه")}
            </button>
          </div>
        </div>
        {previewPath && (
          <div className="vault-path-preview" dir="ltr" title={previewPath}>
            {previewPath}
          </div>
        )}
        {error && (
          <div className="vault-form-error" role="alert">
            {error}
          </div>
        )}
        <div className="row modal-actions">
          <button
            type="button"
            className="outline"
            onClick={onClose}
            disabled={submitting}
          >
            {t("Cancel", "لغو")}
          </button>
          <button
            type="submit"
            className="primary"
            disabled={submitting || !name.trim() || !parent}
          >
            {t("Create vault", "ایجاد دفترچه")}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function VaultHub() {
  const shell = useShell();
  const prefs = shell.preferences;
  const persian = prefs.language === "fa";
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);

  const items: VaultSummary[] = useMemo(() => {
    if (shell.vaultItems?.length || shell.vaults.length === 0) {
      return shell.vaultItems ?? [];
    }
    return shell.vaults.map((vaultPath) => ({
      path: vaultPath,
      name: vaultPath.split("/").pop() || vaultPath,
      parent: vaultPath.slice(0, Math.max(0, vaultPath.lastIndexOf("/"))),
      id: "",
      lastOpened: null,
      modifiedAt: null,
      exists: true,
      format: "spark",
      noteCount: 0,
      noteCountCapped: false,
    }));
  }, [shell.vaultItems, shell.vaults]);

  const filtered = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) {
      return items;
    }
    return items.filter(
      (item) =>
        item.name.toLowerCase().includes(trimmed) ||
        item.path.toLowerCase().includes(trimmed),
    );
  }, [items, query]);

  const currentTheme = (prefs.theme ??
    "system") as (typeof THEME_CYCLE)[number];
  const ThemeIcon =
    currentTheme === "dark" ? Moon : currentTheme === "light" ? Sun : Monitor;

  function cycleTheme() {
    const index = THEME_CYCLE.indexOf(currentTheme);
    const next = THEME_CYCLE[(index + 1) % THEME_CYCLE.length];
    settings({ theme: next }).catch(notify);
  }

  function toggleLanguage() {
    settings({ language: persian ? "en" : "fa" }).catch(notify);
  }

  async function handleAction(action: string, item: VaultSummary) {
    if (action === "open") {
      await switchVault(item.path);
    } else if (action === "convert") {
      await migrate(item.path);
    } else if (action === "rename") {
      const nextName = await ask("Rename vault", item.name);
      if (nextName && nextName.trim() && nextName.trim() !== item.name) {
        await renameVault(item.path, nextName.trim());
      }
    } else if (action === "reveal") {
      await api.revealVault(item.path);
    } else if (action === "forget") {
      await deleteVault(item.path, "forget");
    } else if (action === "trash") {
      const choice = await ask(
        t(
          `Move "${item.name}" to system trash?\n${item.path}`,
          `پوشهٔ «${item.name}» به زباله‌دان سیستم منتقل شود؟\n${item.path}`,
        ),
        "",
        ["Move to trash", "Cancel"],
      );
      if (choice === "Move to trash") {
        await deleteVault(item.path, "trash");
      }
    }
  }

  async function openMenu(
    anchor: HTMLElement | { x: number; y: number },
    item: VaultSummary,
  ) {
    const choices: ActionChoice[] = [];
    if (item.exists) {
      choices.push({ value: "open", label: "Open" });
      if (item.format === "markdown") {
        choices.push({ value: "convert", label: "Convert vault to Spark" });
      }
      choices.push({ value: "rename", label: "Rename" });
      choices.push({ value: "reveal", label: "Show in folder" });
    }
    choices.push({
      value: "forget",
      label: "Remove from list",
      separatorBefore: item.exists,
    });
    if (item.exists) {
      choices.push({
        value: "trash",
        label: "Move to trash",
        danger: true,
      });
    }
    const action = await chooseAction(anchor, choices);
    if (action) {
      await handleAction(action, item).catch(notify);
    }
  }

  return (
    <div className="vault-hub column">
      <header className="row vault-hub-bar">
        <img className="app-mark" src={mark} alt="" />
        <b>Spark</b>
        {shell.version && (
          <span className="vault-hub-version">v{shell.version}</span>
        )}
        <span className="grow" />
        <button
          type="button"
          title={t("Refresh vaults", "بروزرسانی فهرست")}
          aria-label={t("Refresh vaults", "بروزرسانی فهرست")}
          onClick={() => refreshVaults().catch(notify)}
        >
          <RefreshCw />
        </button>
        <button
          type="button"
          title={t("Switch theme", "تغییر پوسته")}
          aria-label={t("Switch theme", "تغییر پوسته")}
          onClick={cycleTheme}
        >
          <ThemeIcon />
        </button>
        <button
          type="button"
          title={t("Switch language", "تغییر زبان")}
          onClick={toggleLanguage}
        >
          <Languages />
          <span>{persian ? "EN" : "فا"}</span>
        </button>
      </header>

      <div className="vault-hub-scroll grow">
        <div className="vault-hub-body">
          <div className="vault-hub-header">
            <h1>
              {items.length > 0
                ? t("Your vaults", "دفترچه‌های شما")
                : t("Welcome to Spark", "به اسپارک خوش آمدید")}
            </h1>
            <p>
              {t(
                "Create a new notebook, open an existing folder, or convert a Markdown vault directly into a Spark folder.",
                "یک دفترچهٔ جدید بسازید، پوشهٔ موجود را باز کنید یا یک دفترچهٔ مارک‌داون را مستقیماً به قالب اسپارک تبدیل کنید.",
              )}
            </p>
            <div className="vault-hub-actions">
              <button
                type="button"
                className="primary"
                onClick={() => setCreating(true)}
              >
                <FolderPlus />
                {t("New vault", "دفترچهٔ جدید")}
              </button>
              <button
                type="button"
                className="outline"
                onClick={() => switchVault().catch(notify)}
              >
                <FolderOpen />
                {t("Open vault", "باز کردن پوشه")}
              </button>
              <button
                type="button"
                className="outline"
                onClick={() => migrate("").catch(notify)}
              >
                <FolderInput />
                {t("Import Markdown vault", "تبدیل دفترچهٔ مارک‌داون")}
              </button>
            </div>
          </div>

          {items.length > 0 ? (
            <section
              className="vault-hub-section"
              aria-label={t("Registered vaults", "دفترچه‌های ثبت‌شده")}
            >
              <div className="row vault-hub-list-header">
                <h4>
                  {t("Vaults on this device", "دفترچه‌های موجود در سیستم")} (
                  {items.length})
                </h4>
                {items.length >= 2 && (
                  <label className="vault-hub-search">
                    <Search aria-hidden="true" />
                    <input
                      value={query}
                      placeholder={t("Filter vaults…", "جستجوی دفترچه…")}
                      onChange={(event) => setQuery(event.target.value)}
                    />
                  </label>
                )}
              </div>

              <div className="vault-hub-list">
                {filtered.map((item) => {
                  const Icon = !item.exists
                    ? AlertTriangle
                    : item.format === "markdown"
                      ? FileText
                      : Sparkles;
                  const noteLabel = formatNoteCount(item);
                  const dateLabel = formatRelativeDate(
                    item.lastOpened ?? item.modifiedAt,
                    persian,
                  );
                  return (
                    <div
                      key={item.path}
                      className={
                        "vault-card" +
                        (!item.exists
                          ? " missing"
                          : item.format === "markdown"
                            ? " legacy"
                            : "")
                      }
                      data-vault-path={item.path}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        openMenu(
                          { x: event.clientX, y: event.clientY },
                          item,
                        ).catch(notify);
                      }}
                    >
                      <button
                        type="button"
                        className="vault-card-main grow"
                        disabled={!item.exists}
                        title={item.path}
                        onClick={() => switchVault(item.path).catch(notify)}
                      >
                        <span className="vault-card-icon" aria-hidden="true">
                          <Icon />
                        </span>
                        <span className="vault-card-info grow">
                          <span className="row vault-card-title-row">
                            <strong className="truncate" dir="auto">
                              {item.name}
                            </strong>
                            <span className={"vault-card-badge " + item.format}>
                              {item.format === "spark"
                                ? "Spark"
                                : item.format === "markdown"
                                  ? t("Markdown", "مارک‌داون")
                                  : t("Missing", "پیدا نشد")}
                            </span>
                            {noteLabel && (
                              <span className="vault-card-meta">
                                {noteLabel}
                              </span>
                            )}
                          </span>
                          <span className="row vault-card-sub-row">
                            <span
                              className="vault-card-path grow truncate"
                              dir="ltr"
                            >
                              {item.path}
                            </span>
                            {dateLabel && (
                              <span className="vault-card-date">
                                {dateLabel}
                              </span>
                            )}
                          </span>
                        </span>
                        {item.exists && (
                          <ArrowUpRight
                            className="vault-card-arrow"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                      <button
                        type="button"
                        className="vault-card-more"
                        aria-haspopup="menu"
                        aria-expanded={false}
                        aria-label={t("Vault actions", "عملیات دفترچه")}
                        title={t("Vault actions", "عملیات دفترچه")}
                        onClick={(event) => {
                          event.stopPropagation();
                          openMenu(event.currentTarget, item).catch(notify);
                        }}
                      >
                        <MoreHorizontal />
                      </button>
                    </div>
                  );
                })}
                {!filtered.length && (
                  <div className="vault-hub-empty">
                    {t("No matching vaults", "دفترچه‌ای با این نام پیدا نشد")}
                  </div>
                )}
              </div>
            </section>
          ) : (
            <div className="vault-hub-empty-card">
              <Sparkles aria-hidden="true" />
              <strong>
                {t("No vaults yet", "هنوز دفترچه‌ای ثبت نشده است")}
              </strong>
              <p>
                {t(
                  "Create your first Spark vault or open an existing folder to get started.",
                  "اولین دفترچهٔ اسپارک خود را بسازید یا یک پوشهٔ موجود را باز کنید.",
                )}
              </p>
            </div>
          )}

          <footer className="vault-hub-footer">
            <label className="row vault-hub-startup">
              <input
                type="checkbox"
                role="switch"
                checked={Boolean(prefs.startOnVaultHub)}
                onChange={(event) =>
                  settings({ startOnVaultHub: event.target.checked }).catch(
                    notify,
                  )
                }
              />
              <span>
                {t(
                  "Show vault manager on startup",
                  "نمایش صفحهٔ دفترچه‌ها هنگام شروع برنامه",
                )}
              </span>
            </label>
          </footer>
        </div>
      </div>

      {creating && <CreateVaultDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
