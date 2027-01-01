// Preview from saved Markdown and apply through the existing revision-checked save API.
import { useState } from "react";
import { api, ask, excluded, flushAll, get, notify, t } from "./store";
import {
  compileVaultQuery,
  lineTypes,
  matchingColumn,
  foldSearchText,
} from "../core/vaultSearch.js";

type Change = {
  vault: string;
  name: string;
  revision: string;
  text: string;
  examples: { before: string; after: string }[];
  count: number;
};

export async function savePreviewedChanges(
  changes: Omit<Change, "examples" | "count">[],
) {
  await flushAll();
  const failed: string[] = [];
  for (const change of changes) {
    try {
      const open = get().notes.get(change.name);
      if (
        get().root !== change.vault ||
        open?.dirty ||
        open?.saving ||
        open?.conflict
      ) {
        failed.push(change.name);
        continue;
      }
      const result = await api.save({ ...change, preserveLineEndings: true });
      if (result.conflict) {
        failed.push(change.name);
      }
    } catch {
      failed.push(change.name);
    }
  }
  return failed;
}

export function ReplacePanel({ initialQuery }: { initialQuery: string }) {
  const [find, setFind] = useState(initialQuery);
  const [replacement, setReplacement] = useState("");
  const [scope, setScope] = useState("");
  const [regex, setRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [whole, setWhole] = useState(false);
  const [preview, setPreview] = useState<Change[]>(null);
  const [omitted, setOmitted] = useState(new Set<string>());
  const [busy, setBusy] = useState(false);
  function update<T>(value: T, setter: (value: T) => void) {
    setPreview(null);
    setter(value);
  }
  async function build() {
    if (!find || busy) {
      return;
    }
    setBusy(true);
    setPreview(null);
    try {
      const expression = regex
        ? find
        : find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const pattern = new RegExp(
        whole
          ? "(?<![\\p{L}\\p{N}_])(?:" + expression + ")(?![\\p{L}\\p{N}_])"
          : expression,
        caseSensitive ? "gu" : "giu",
      );
      const { noteTests, terms, types } = compileVaultQuery(scope);
      await flushAll();
      const { root, snapshot } = get();
      const changes: Change[] = [];
      for (const entry of snapshot.entries) {
        if (
          entry.directory ||
          !/\.md$/i.test(entry.name) ||
          excluded(entry.name) ||
          !noteTests.every((test) => test(entry))
        ) {
          continue;
        }
        const note = await api.note(entry.name);
        if (get().root !== root || note.vault !== root) {
          return;
        }
        if (note.text === null) {
          continue;
        }
        const kinds = types.length ? lineTypes(note.text) : new Map();
        const lines: string[] = note.text.split(/(\r\n|\r|\n)/);
        if (
          terms.some(
            ({ find, negate }) =>
              negate &&
              lines.some((line) => find(foldSearchText(line), line) >= 0),
          )
        ) {
          continue;
        }
        const examples: Change["examples"] = [];
        let count = 0;
        for (let index = 0; index < lines.length; index += 2) {
          const before = lines[index];
          const lineKinds = kinds.get(index / 2 + 1);
          if (
            !types.every(
              ({ value, negate }) => Boolean(lineKinds?.has(value)) !== negate,
            ) ||
            matchingColumn(terms, before) < 0
          ) {
            continue;
          }
          const after = regex
            ? before.replace(pattern, replacement)
            : before.replace(pattern, () => replacement);
          if (before !== after) {
            count += [...before.matchAll(pattern)].length;
            if (examples.length < 12) {
              examples.push({ before, after });
            }
            lines[index] = after;
          }
        }
        if (count) {
          changes.push({
            vault: note.vault,
            name: note.name,
            revision: note.revision,
            text: lines.join(""),
            examples,
            count,
          });
        }
      }
      setOmitted(new Set());
      setPreview(changes);
    } catch (error) {
      notify(error);
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    const changes = preview.filter(({ name }) => !omitted.has(name));
    setBusy(true);
    try {
      const confirm = t("Replace all", "جایگزینی همه");
      if (
        (await ask(
          t(
            "Apply the previewed replacements?",
            "جایگزینی‌های پیش‌نمایش اعمال شوند؟",
          ),
          "",
          [confirm, t("Cancel", "انصراف")],
        )) !== confirm
      ) {
        return;
      }
      const failed = await savePreviewedChanges(changes);
      setPreview(null);
      if (failed.length) {
        notify(
          t("Could not update ", "به‌روزرسانی انجام نشد برای ") +
            failed.join(", "),
        );
      } else {
        notify(t("Replacements saved", "جایگزینی‌ها ذخیره شدند"));
      }
    } catch (error) {
      notify(error);
    } finally {
      setBusy(false);
    }
  }
  const count = preview?.reduce(
    (total, change) => total + (omitted.has(change.name) ? 0 : change.count),
    0,
  );
  return (
    <fieldset className="replace-panel column" disabled={busy} aria-busy={busy}>
      <input
        data-search-entry
        autoFocus
        aria-label={t("Find", "یافتن")}
        placeholder={t("Find", "یافتن")}
        dir="auto"
        value={find}
        onChange={(event) => update(event.target.value, setFind)}
      />
      <input
        placeholder={t("Replace with", "جایگزین")}
        dir="auto"
        value={replacement}
        onChange={(event) => update(event.target.value, setReplacement)}
      />
      <input
        placeholder={t("Only in…", "فقط در…")}
        dir="auto"
        value={scope}
        onChange={(event) => update(event.target.value, setScope)}
      />
      <div className="replace-options">
        <label>
          <input
            type="checkbox"
            checked={caseSensitive}
            onChange={(event) => update(event.target.checked, setCaseSensitive)}
          />
          <span>{t("Match case", "تطبیق بزرگی حروف")}</span>
        </label>
        <label>
          <input
            type="checkbox"
            checked={whole}
            onChange={(event) => update(event.target.checked, setWhole)}
          />
          <span>{t("Whole words", "کلمهٔ کامل")}</span>
        </label>
        <label>
          <input
            type="checkbox"
            checked={regex}
            onChange={(event) => update(event.target.checked, setRegex)}
          />
          <span>{t("Regular expression", "عبارت منظم")}</span>
        </label>
      </div>
      <button className="outline" disabled={!find} onClick={build}>
        {t("Preview replacements", "پیش‌نمایش جایگزینی")}
      </button>
      {preview && (
        <>
          <p className="search-status" role="status">
            {count}{" "}
            {t(count === 1 ? "replacement" : "replacements", "جایگزینی")}
          </p>
          {preview.map(({ name, examples }) => (
            <section className="search-group" key={name}>
              <label className="replace-file-check">
                <input
                  type="checkbox"
                  checked={!omitted.has(name)}
                  onChange={(event) => {
                    const next = new Set(omitted);
                    if (event.target.checked) {
                      next.delete(name);
                    } else {
                      next.add(name);
                    }
                    setOmitted(next);
                  }}
                />
                <bdi className="truncate">{name}</bdi>
              </label>
              {examples.map(({ before, after }, index) => (
                <div className="replace-example" key={index} dir="auto">
                  <del>{before}</del>
                  <ins>{after}</ins>
                </div>
              ))}
            </section>
          ))}
          <button className="primary" disabled={!count} onClick={apply}>
            {t("Replace all", "جایگزینی همه")}
          </button>
        </>
      )}
    </fieldset>
  );
}
