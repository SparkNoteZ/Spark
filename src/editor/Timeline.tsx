import React, { useEffect, useRef, useState } from "react";
import { api, t, type Note } from "../renderer/store";
import { historyTime, changes } from "../core/history.js";

type Entry = { file: string; after?: string; added?: string; removed?: string };
type Revision = { text: string; model?: Note["nativeDocument"] };
export function Timeline({
  note,
  close,
  restore,
}: {
  note: Note;
  close: () => void;
  restore: (text: string, model: Revision["model"]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [entries, setEntries] = useState<Entry[]>();
  const [selected, select] = useState<Entry>();
  const [error, setError] = useState(false);
  const [current, compareCurrent] = useState(false);
  const [snapshot, setSnapshot] = useState<{
    entry: Entry;
    before: Revision;
    after: Revision;
  }>();
  const name = note.name;
  useEffect(() => {
    const popup = dialog.current;
    let cancelled = false;
    popup.showModal();
    api
      .history({ name, timeline: true })
      .then((items: Entry[]) => {
        if (cancelled) {
          return;
        }
        setEntries(items);
        select(items[0]);
      })
      .catch(() => {
        if (!cancelled) {
          setError(true);
        }
      });
    return () => {
      cancelled = true;
      if (popup.open) {
        popup.close();
      }
    };
  }, [name]);
  useEffect(() => {
    if (!selected) {
      return;
    }
    let cancelled = false;
    setError(false);
    async function load() {
      const read = (version: string) =>
        api.history({ name, version, structured: true });
      const before = await read(selected.file);
      const after = selected.after ? await read(selected.after) : before;
      if (!cancelled) {
        setSnapshot({ entry: selected, before, after });
      }
    }
    load().catch(() => {
      if (!cancelled) {
        setError(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [name, selected]);
  const ready = selected && snapshot?.entry === selected;
  const compare = current || !selected?.after;
  const diff =
    ready &&
    changes(
      compare ? snapshot.after.text : snapshot.before.text,
      compare ? note.text : snapshot.after.text,
    );
  return (
    <dialog className="history-dialog" ref={dialog} onCancel={close}>
      <header>
        <strong>{t("Local history", "تاریخچهٔ محلی")}</strong>
        <span className="grow truncate">{name}</span>
        <button onClick={close}>{t("Close", "بستن")}</button>
      </header>
      {error && (
        <p role="alert">{t("Cannot load revision", "خواندن نسخه ممکن نیست")}</p>
      )}
      {entries?.length === 0 ? (
        <p>{t("No saved revisions yet", "هنوز نسخه‌ای ذخیره نشده است")}</p>
      ) : (
        <div className="history-grid">
          <nav>
            {entries?.map((item, index) => {
              const date = historyTime(item.file);
              return (
                <button
                  key={item.file}
                  aria-pressed={selected === item}
                  onClick={() => {
                    select(item);
                    compareCurrent(false);
                  }}
                >
                  {date
                    ? new Date(date).toLocaleString(t("en", "fa-IR"))
                    : t("Earlier revision", "نسخهٔ قدیمی")}{" "}
                  · #{entries.length - index}
                  {!item.after && (
                    <small>{t("Archived copy", "نسخهٔ بایگانی")}</small>
                  )}
                  {item.added != null && (
                    <span dir="ltr">
                      <b className="added">+{item.added}</b>{" "}
                      <b className="removed">−{item.removed}</b>
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
          {ready && (
            <section className="history-content">
              <div className="row">
                <button
                  disabled={!selected.after}
                  aria-pressed={!compare}
                  onClick={() => compareCurrent(false)}
                >
                  {t("This save", "همین ذخیره")}
                </button>
                <button
                  aria-pressed={compare}
                  onClick={() => compareCurrent(true)}
                >
                  {t("Compare with current", "مقایسه با متن فعلی")}
                </button>
              </div>
              <pre>
                {diff
                  ? diff.parts.map((change, i) => (
                      <div
                        dir="auto"
                        key={i}
                        className={
                          change.added
                            ? "added"
                            : change.removed
                              ? "removed"
                              : ""
                        }
                      >
                        {change.added ? "+ " : change.removed ? "− " : "  "}
                        {change.value}
                      </div>
                    ))
                  : t("Comparison too large", "مقایسه بیش از حد بزرگ است")}
              </pre>
              {note.mode === "Live" && (
                <div className="row">
                  <button
                    onClick={() =>
                      restore(snapshot.after.text, snapshot.after.model)
                    }
                  >
                    {t("Restore revision", "بازیابی نسخه")}
                  </button>
                  {selected.after && (
                    <button
                      onClick={() =>
                        restore(snapshot.before.text, snapshot.before.model)
                      }
                    >
                      {t(
                        "Restore before this save",
                        "بازیابی قبل از این ذخیره",
                      )}
                    </button>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </dialog>
  );
}
