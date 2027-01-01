import React, { useState } from "react";
import {
  GraduationCap,
  Palette,
  PanelLeft,
  Type,
  Languages,
  Files,
  CalendarDays,
  RefreshCw,
  FileDown,
  Puzzle,
  Keyboard,
  Download,
  Info,
  Search,
  Check,
} from "lucide-react";
import {
  panels,
  api,
  ask,
  flushAll,
  refresh,
  settings,
  setCorePlugin,
  t,
  useShell,
  notify,
} from "./store";
import { CORE_PLUGINS } from "../core/corePlugins.js";
import { localize } from "./i18n";
import { exportThemes, paperSizes } from "../core/export-themes";
import { dailyNote } from "./daily";
import mark from "../../resources/icon.svg";
import "./settings.css";

// Each section has one home. Search uses the same fields, including translated
// labels, so editing a search result updates the very same preference.
export function Settings() {
  const shell = useShell();
  const prefs = shell.preferences;
  const [selected, select] = useState("appearance");
  const [query, search] = useState("");
  const sections = [
    ["appearance", Palette, t("Appearance", "ظاهر")],
    ["sidebar", PanelLeft, t("Sidebar & tools", "نوار کناری و ابزارها")],
    ["editor", Type, t("Editor", "ویرایشگر")],
    ["language", Languages, t("Languages", "زبان‌ها")],
    ["files", Files, t("Files & links", "فایل‌ها و پیوندها")],
    ["daily", CalendarDays, t("Daily notes & capture", "روزانه و ثبت سریع")],
    ["sync", RefreshCw, t("Sync & backup", "همگام‌سازی و پشتیبان")],
    ["cards", GraduationCap, t("Flashcards", "کارت‌های مرور")],
    ["pdf", FileDown, t("PDF & preview", "خروجی و پیش‌نمایش")],
    ["plugins", Puzzle, t("Plugins", "افزونه‌ها")],
    ["keys", Keyboard, t("Shortcuts", "میان‌برها")],
    ["updates", Download, t("Updates", "به‌روزرسانی")],
    ["about", Info, t("About", "درباره")],
  ] as const;
  const filter = query.trim().toLowerCase();
  const match = (value: string) => value.toLowerCase().includes(filter);
  function row(
    key: string,
    title: string,
    control: React.ReactNode,
    hint = "",
  ) {
    return (
      <div
        className="pref-row"
        key={key}
        data-search={title + " " + key + " " + hint}
      >
        <div>
          <strong>{title}</strong>
          {hint && <p>{hint}</p>}
        </div>
        {control}
      </div>
    );
  }
  function toggle(key: string, title: string, fallback = true, hint = "") {
    return row(
      key,
      title,
      <input
        type="checkbox"
        role="switch"
        aria-label={title}
        checked={prefs[key] ?? fallback}
        onChange={(event) => settings({ [key]: event.target.checked })}
      />,
      hint,
    );
  }
  function text(
    key: string,
    title: string,
    fallback = "",
    hint = "",
    list?: string,
  ) {
    return row(
      key,
      title,
      <input
        aria-label={title}
        dir="auto"
        list={list}
        defaultValue={prefs[key] ?? fallback}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.currentTarget.blur();
          }
        }}
        onBlur={(event) => settings({ [key]: event.target.value.trim() })}
      />,
      hint,
    );
  }
  function choices(
    key: string,
    title: string,
    values: string[],
    labels?: string[],
    hint = "",
  ) {
    return row(
      key,
      title,
      <select
        aria-label={title}
        value={prefs[key] ?? values[0]}
        onChange={(event) => settings({ [key]: event.target.value })}
      >
        {values.map((value, i) => (
          <option key={value} value={value}>
            {labels?.[i] ?? localize(value)}
          </option>
        ))}
      </select>,
      hint,
    );
  }
  function slider(
    key: string,
    title: string,
    fallback: number,
    min: number,
    max: number,
    step: number,
    unit = "",
  ) {
    const value = prefs[key] ?? fallback;
    return row(
      key,
      title,
      <div className="pref-range">
        <input
          type="range"
          aria-label={title}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(event) => settings({ [key]: Number(event.target.value) })}
        />
        <output>
          {value}
          {unit}
        </output>
      </div>,
    );
  }
  async function plugin(op: string, id?: string) {
    const plugins = await api.plugin({ op, id });
    refresh({ plugins });
    settings({ pluginList: Object.keys(plugins) });
  }
  function railToggle(key: string, title: string, hint = "") {
    const railTools = prefs.railTools ?? {};
    const checked = railTools[key] !== false;
    return row(
      "rail-" + key,
      title,
      <input
        type="checkbox"
        role="switch"
        aria-label={title}
        checked={checked}
        onChange={(event) => {
          const enabled = event.target.checked;
          if (!enabled && key !== "Daily") {
            panels.close(key);
          }
          settings({ railTools: { ...railTools, [key]: enabled } });
        }}
      />,
      hint,
    );
  }
  const modes = ["system", "light", "dark"];
  const colors = ["", "#7054dc", "#3478dc", "#108675", "#c07824", "#cc5069"];
  const groups: Record<string, React.ReactElement[]> = {
    appearance: [
      <div
        className="theme-choices"
        key="theme"
        data-search="theme mode light dark system تم روشن تیره"
      >
        {modes.map((mode) => (
          <button
            key={mode}
            aria-pressed={(prefs.theme ?? "system") === mode}
            onClick={() => settings({ theme: mode })}
          >
            <div className={"theme-sample " + mode}>
              <i />
              <span />
              <span />
              <span />
            </div>
            <div className="row">
              {localize(mode)}
              {(prefs.theme ?? "system") === mode && <Check />}
            </div>
          </button>
        ))}
      </div>,
      row(
        "accent",
        t("Accent color", "رنگ اصلی"),
        <div className="swatches">
          {colors.map((color) => (
            <button
              key={color}
              title={color || t("Theme default", "پیش‌فرض پوسته")}
              style={{
                background:
                  color || "linear-gradient(135deg,#999 50%,#ddd 50%)",
              }}
              aria-pressed={(prefs.accent ?? "") === color}
              onClick={() => settings({ accent: color })}
            >
              {(prefs.accent ?? "") === color && <Check />}
            </button>
          ))}
        </div>,
      ),
      slider(
        "uiZoom",
        t("Interface zoom", "بزرگ‌نمایی رابط"),
        100,
        80,
        140,
        5,
        "%",
      ),
      toggle(
        "toolbar",
        t("Shared toolbar", "نوار ابزار مشترک"),
        false,
        t(
          "Show the fixed formatting bar above the editor in addition to the floating selection toolbar",
          "نمایش نوار ابزار ثابت بالای ویرایشگر علاوه بر نوار شناور انتخاب متن",
        ),
      ),
      toggle("statusBar", t("Show status bar", "نمایش نوار وضعیت")),
      toggle(
        "animations",
        t("Animations", "پویانمایی‌ها"),
        true,
        t("Panels, menus and block movement", "حرکت پنل‌ها، منوها و بلوک‌ها"),
      ),
    ],
    sidebar: [
      row(
        "rail-core",
        t("Core tools", "ابزارهای ضروری"),
        <span>
          {t(
            "New note · Files · Search · Settings",
            "یادداشت جدید · فایل‌ها · جستجو · تنظیمات",
          )}
        </span>,
        t(
          "Essential navigation items always remain pinned in the sidebar rail.",
          "ابزارهای اصلی همیشه در نوار کناری باقی می‌مانند.",
        ),
      ),
      railToggle(
        "Tags",
        t("Tags", "برچسب‌ها"),
        t("Browse and rename vault tags", "مرور و مدیریت برچسب‌های مخزن"),
      ),
      railToggle(
        "Bookmarks",
        t("Bookmarks", "نشان‌ها"),
        t(
          "Pin notes, searches and groups",
          "سنجاق کردن یادداشت‌ها، جستجوها و گروه‌ها",
        ),
      ),
      railToggle(
        "Graph",
        t("Graph", "گراف"),
        t(
          "Interactive note and folder graph",
          "نمای گراف ارتباط یادداشت‌ها و پوشه‌ها",
        ),
      ),
      railToggle(
        "Daily",
        t("Today's note", "یادداشت امروز"),
        t(
          "Quick button for daily notes",
          "دکمهٔ سریع برای باز کردن یادداشت روزانه",
        ),
      ),
      railToggle(
        "Flashcards",
        t("Flashcards", "کارت‌های مرور"),
        t("Spaced repetition review deck", "مرور کارت‌های یادگیری با فاصله"),
      ),
      railToggle(
        "Outline",
        t("Outline", "سرفصل‌ها"),
        t("Heading structure of the open note", "فهرست سرفصل‌های یادداشت فعال"),
      ),
      railToggle(
        "Backlinks",
        t("Backlinks", "پیوندها"),
        t("Incoming and outgoing note links", "پیوندهای ورودی و خروجی یادداشت"),
      ),
      railToggle(
        "Comments",
        t("Comments", "دیدگاه‌ها"),
        t(
          "Local margin comments for notes",
          "یادداشت‌های حاشیه و دیدگاه‌های محلی",
        ),
      ),
    ],
    editor: [
      choices(
        "editorMode",
        t("Default editing mode", "حالت پیش‌فرض ویرایش"),
        ["Live", "Read-only"],
        undefined,
        t(
          "Applies when opening a note.",
          "هنگام باز کردن یادداشت اعمال می‌شود.",
        ),
      ),
      slider(
        "lineHeight",
        t("Line spacing", "فاصلهٔ سطرها"),
        1.7,
        1.2,
        2.4,
        0.05,
      ),
      toggle(
        "readableWidth",
        t("Readable line width", "عرض محدود برای خواندن"),
      ),
      toggle(
        "autoPair",
        t(
          "Auto-close brackets, quotes and code",
          "تکمیل خودکار پرانتز، نقل‌قول و کد",
        ),
        true,
      ),
      toggle(
        "spellcheck",
        t("Spell check", "بررسی املا"),
        false,
        t(
          "Underline misspelled words and right-click for corrections.",
          "زیر واژه‌های دارای غلط املایی خط کشیده می‌شود. برای دیدن پیشنهادها راست‌کلیک کنید.",
        ),
      ),

      toggle("slash", t("Slash commands", "فرمان‌های اسلش")),
      slider(
        "autosaveMs",
        t("Autosave delay", "تأخیر ذخیرهٔ خودکار"),
        500,
        200,
        3000,
        100,
        " ms",
      ),
    ],
    language: [
      choices(
        "language",
        t("Interface language", "زبان رابط کاربری"),
        ["en", "fa"],
        ["English", "فارسی"],
      ),
      choices(
        "fallbackDirection",
        t("Default text direction", "جهت پیش‌فرض متن"),
        ["auto", "rtl", "ltr"],
        [t("Interface language", "زبان برنامه"), "RTL", "LTR"],
        t(
          "For blocks without words. Explicit directions take precedence.",
          "برای بلوک‌های بدون کلمه. جهت دستی اولویت دارد.",
        ),
      ),
    ],
    files: [
      toggle(
        "startOnVaultHub",
        t(
          "Show vault manager on startup",
          "نمایش صفحهٔ دفترچه‌ها هنگام شروع برنامه",
        ),
        false,
        t(
          "Start on the vaults list instead of reopening the last vault automatically.",
          "به‌جای باز کردن خودکار آخرین دفترچه، برنامه در صفحهٔ فهرست دفترچه‌ها باز شود.",
        ),
      ),
      text(
        "newFolder",
        t("New notes folder", "پوشهٔ یادداشت‌های جدید"),
        "",
        t("Leave blank for the vault root.", "برای ریشهٔ مخزن خالی بگذارید."),
      ),
      choices(
        "attachmentMode",
        t("Attachment location", "محل پیوست‌ها"),
        ["folder", "root", "note", "subfolder"],
        [
          t("Specific folder", "پوشهٔ مشخص"),
          t("Vault root", "ریشه"),
          t("Next to note", "کنار یادداشت"),
          t("Note subfolder", "زیرپوشهٔ یادداشت"),
        ],
      ),
      text(
        "attachments",
        t("Attachment folder", "پوشهٔ پیوست‌ها"),
        "Attachments",
      ),
      choices(
        "updateLinks",
        t("When moving or renaming", "هنگام جابه‌جایی یا تغییر نام"),
        ["ask", "always", "never"],
        [
          t("Ask", "پرسش"),
          t("Update links", "اصلاح پیوندها"),
          t("Leave unchanged", "بدون تغییر"),
        ],
      ),
      toggle(
        "confirmDelete",
        t("Confirm before moving to trash", "تأیید پیش از انتقال به زباله‌دان"),
      ),
      toggle(
        "showAttachments",
        t("Show attachments in Files", "نمایش پیوست‌ها در فایل‌ها"),
      ),
      toggle("showAllFiles", t("Show all files", "نمایش همهٔ فایل‌ها"), false),
      text(
        "excludedFolders",
        t("Excluded folders", "پوشه‌های مستثنا"),
        "",
        t(
          "Comma-separated paths hidden from search and graph.",
          "مسیرهای مخفی در جست‌وجو و گراف را با ویرگول جدا کنید.",
        ),
      ),
    ],
    daily: [
      text("dailyFolder", t("Daily notes folder", "پوشهٔ روزانه"), "Daily"),
      text(
        "dailyFormat",
        t("File name format", "الگوی نام فایل"),
        "YYYY-MM-DD",
        "YYYY · MM · DD",
      ),
      text(
        "dailyTemplate",
        t("Template note", "یادداشت الگو"),
        "",
        "{{date}} · {{time}} · {{title}}",
      ),
      text(
        "captureTarget",
        t("Capture note", "یادداشت مقصد"),
        "",
        t(
          "Blank saves to today’s note.",
          "اگر خالی باشد در یادداشت امروز ذخیره می‌شود.",
        ),
      ),
      text(
        "captureFormat",
        t("Captured line", "الگوی ثبت سریع"),
        "- {{time}} {{text}}",
      ),
      row(
        "openDaily",
        t("Today", "امروز"),
        <button onClick={() => dailyNote().catch(notify)}>
          {t("Open daily note", "باز کردن روزانه")}
        </button>,
      ),
    ],
    sync: [
      row(
        "profile",
        t("Shared preferences", "تنظیمات مشترک"),
        <button
          onClick={async () => {
            const result = await api.profile();
            if (result) {
              refresh(result);
            }
          }}
        >
          {t("Choose profile folder", "انتخاب پوشهٔ تنظیمات")}
        </button>,
        shell.profile ||
          t(
            "Select a synced folder outside your vault.",
            "یک پوشهٔ همگام خارج از مخزن انتخاب کنید.",
          ),
      ),
      row(
        "vaultId",
        t("Vault ID", "شناسهٔ مخزن"),
        <button
          onClick={async () => {
            const id = await ask("Shared vault ID", shell.id);
            if (id) {
              refresh({ id: await api.bind(id) });
            }
          }}
        >
          {t("Link shared ID", "اتصال به شناسهٔ مشترک")}
        </button>,
        shell.id,
      ),
    ],
    cards: [
      slider(
        "retention",
        t("Desired retention", "ماندگاری هدف"),
        90,
        70,
        99,
        1,
        "%",
      ),
      slider(
        "newCards",
        t("New cards per day", "کارت تازه در روز"),
        20,
        0,
        100,
        1,
      ),
      slider(
        "maxInterval",
        t("Maximum interval (days)", "بیشترین فاصله به روز"),
        365,
        1,
        3650,
        1,
      ),
      text(
        "learningSteps",
        t("Learning steps (minutes)", "مراحل یادگیری به دقیقه"),
        "1 10",
      ),
      text(
        "relearningSteps",
        t("Relearning steps (minutes)", "مراحل بازآموزی به دقیقه"),
        "10",
      ),
      row(
        "review",
        t("Review cards", "مرور کارت‌ها"),
        <button onClick={() => panels.open("Flashcards")}>
          {t("Review", "مرور")}
        </button>,
        t(
          "Tag a note #flashcards and write question::answer. Progress stays on this device.",
          "برچسب #flashcards و پرسش::پاسخ را به یادداشت اضافه کنید. پیشرفت روی همین دستگاه ذخیره می‌شود.",
        ),
      ),
    ],
    pdf: [
      text(
        "author",
        t("Author name", "نام نویسنده"),
        "",
        t(
          "Used automatically in Article title blocks.",
          "به‌صورت خودکار در بلوک عنوان مقاله استفاده می‌شود.",
        ),
      ),
      toggle(
        "pdfComments",
        t("Include open comments in PDF", "نمایش دیدگاه‌های باز در PDF"),
        false,
        t(
          "Note comments stay local. When enabled they appear at the end of the PDF.",
          "دیدگاه‌ها محلی هستند و با فعال کردن این گزینه در پایان PDF می‌آیند.",
        ),
      ),
      choices(
        "pdfTheme",
        t("Document theme", "پوستهٔ سند"),
        Object.keys(exportThemes),
        Object.entries(exportThemes).map(([name, theme]) =>
          t(name, theme.name),
        ),
      ),
      choices("paper", t("Paper size", "اندازهٔ کاغذ"), Object.keys(paperSizes)),
      choices(
        "exportFolder",
        t("Export to", "مقصد خروجی"),
        ["dialog", "root", "note"],
        [
          t("Last location", "مکان قبلی"),
          t("Vault root", "ریشهٔ مخزن"),
          t("Next to note", "کنار یادداشت"),
        ],
      ),
      toggle(
        "openAfterExport",
        t("Open after export", "باز کردن پس از خروجی"),
        false,
      ),
      slider(
        "previewDelay",
        t("Preview update delay", "تأخیر پیش‌نمایش"),
        400,
        100,
        2000,
        50,
        " ms",
      ),
      choices(
        "previewZoom",
        t("Default preview zoom", "بزرگ‌نمایی پیش‌نمایش"),
        ["fit", "75", "100", "125"],
        [t("Fit width", "عرض صفحه"), "75%", "100%", "125%"],
      ),
    ],
    plugins: [
      <h3 className="pref-subheading" key="core-plugins-heading">
        {t("Built-in plugins", "افزونه‌های داخلی")}
      </h3>,
      ...CORE_PLUGINS.map((item) => {
        const title = t(item.title.en, item.title.fa);
        const description = t(item.description.en, item.description.fa);
        const enabled = item.isEnabled(shell.corePlugins);
        return row(
          "core-plugin-" + item.id,
          title,
          <input
            type="checkbox"
            role="switch"
            aria-label={title}
            checked={enabled}
            onChange={(event) => {
              setCorePlugin(item.id, event.target.checked).catch(notify);
            }}
          />,
          description,
        );
      }),
      <h3 className="pref-subheading" key="installed-plugins-heading">
        {t("Installed plugins", "افزونه‌های نصب‌شده")}
      </h3>,
      row(
        "install",
        t("Install plugin", "نصب افزونه"),
        <div className="row">
          <button onClick={() => plugin("install")}>
            {t("Folder", "پوشه")}
          </button>
          <button onClick={() => plugin("bundle")}>
            {t("Package", "بسته")}
          </button>
        </div>,
      ),
      ...Object.entries(shell.plugins).map(([id, item]) =>
        row(
          id,
          item.manifest.name,
          <div className="row">
            <input
              type="checkbox"
              role="switch"
              aria-label={item.manifest.name}
              checked={item.enabled}
              onChange={() => plugin("toggle", id)}
            />
            <button onClick={() => plugin("remove", id)}>
              {t("Remove", "حذف")}
            </button>
          </div>,
          id,
        ),
      ),
    ],
    keys: [
      choices("shortcut", t("Command palette", "فهرست فرمان‌ها"), [
        "Ctrl+K",
        "Ctrl+P",
        "Ctrl+J",
      ]),
      choices("captureShortcut", t("Quick capture", "ثبت سریع"), [
        "Ctrl+Shift+C",
        "Ctrl+Shift+Q",
        "Ctrl+Shift+I",
      ]),
      row("today", t("Daily note", "یادداشت روزانه"), <kbd>Ctrl Shift D</kbd>),
      row("save", t("Save", "ذخیره"), <kbd>Ctrl S</kbd>),
      row(
        "search-vault",
        t("Search in vault", "جستجو در مخزن"),
        <kbd>Ctrl Shift F</kbd>,
      ),
      row(
        "replace-vault",
        t("Replace in vault", "جایگزینی در مخزن"),
        <kbd>Ctrl Shift H</kbd>,
      ),
      row("graph-key", t("Graph view", "نمای گراف"), <kbd>Ctrl G</kbd>),
      row("slash-key", t("Insert block menu", "منوی درج بلوک"), <kbd>/</kbd>),
      row(
        "inline-math-key",
        t("Inline formula", "فرمول درون‌خطی"),
        <kbd>Ctrl M</kbd>,
      ),
      row(
        "block-math-key",
        t("Display formula", "فرمول بلوکی"),
        <kbd>Ctrl Shift M</kbd>,
      ),
      row(
        "move-block-key",
        t("Move block up / down", "جابه‌جایی بلوک به بالا/پایین"),
        <kbd>Alt ↑ / ↓</kbd>,
      ),
      row(
        "format-key",
        t("Bold / Italic / Underline", "ضخیم / مورب / زیرخط"),
        <kbd>Ctrl B / I / U</kbd>,
      ),
    ],
    updates: [
      row(
        "release-source",
        t("Release source", "منبع به‌روزرسانی"),
        <button
          onClick={() =>
            api.external("https://github.com/SparkNoteZ/Spark/releases")
          }
        >
          {t("Spark releases", "نسخه‌های اسپارک")}
        </button>,
      ),
      ...(shell.canAutoUpdate
        ? [
            toggle(
              "automatic",
              t("Automatic updates", "به‌روزرسانی خودکار"),
              false,
            ),
            row(
              "update",
              t("GitHub releases", "نسخه‌های گیت‌هاب"),
              <div className="row">
                {["check", "download", "install"].map((action) => (
                  <button
                    key={action}
                    onClick={async () => {
                      try {
                        await flushAll();
                        await api.update(action);
                      } catch (error) {
                        notify(error);
                      }
                    }}
                  >
                    {localize(action)}
                  </button>
                ))}
              </div>,
            ),
          ]
        : [
            row(
              "update-managed",
              t("App updates", "به‌روزرسانی برنامه"),
              <span className="pref-badge">
                {t("Managed by package manager", "مدیریت توسط بستهٔ سیستم")}
              </span>,
              t(
                "Use your package manager for RPM installations or download an installer from GitHub Releases.",
                "برای نسخهٔ RPM از مدیر بستهٔ سیستم استفاده کنید یا نصب‌کنندهٔ جدید را از گیت‌هاب بگیرید.",
              ),
            ),
          ]),
    ],
    about: [
      row(
        "spark",
        "Spark " + shell.version,
        <img width="58" src={mark} />,
        t(
          "Local Markdown workspace",
          "فضای کار محلی برای یادداشت‌های مارک‌داون",
        ),
      ),
    ],
  };
  const visible = sections
    .map(([key, icon, title]) => {
      let rows = groups[key];
      if (filter && !match(title)) {
        rows = rows.filter((item) => match(item.props["data-search"] ?? ""));
      }
      return { key, icon, title, rows };
    })
    .filter((section) => section.rows.length);
  return (
    <div className="preferences" dir={t("ltr", "rtl")}>
      <nav>
        <label className="pref-search">
          <Search />
          <input
            placeholder={t("Find a setting", "جستجوی تنظیمات")}
            value={query}
            onChange={(event) => search(event.target.value)}
          />
        </label>
        {visible.map(({ key, icon: Icon, title }) => (
          <button
            key={key}
            aria-pressed={!filter && selected === key}
            onClick={() => {
              search("");
              select(key);
            }}
          >
            <Icon />
            {title}
          </button>
        ))}
      </nav>
      <div key={selected} className="pref-scroll">
        {visible
          .filter((section) => filter || selected === section.key)
          .map(({ key, title, rows }) => (
            <section className="pref-section" key={key}>
              <h2>{title}</h2>
              {rows}
            </section>
          ))}
        {!visible.length && (
          <p>{t("No matching settings", "تنظیمی پیدا نشد")}</p>
        )}
      </div>
    </div>
  );
}
