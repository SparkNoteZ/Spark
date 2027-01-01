import React, { useEffect, useState } from "react";
import { get, api, useShell, excluded, notify, t, openNote } from "./store";
import { cardsIn, reviewTime } from "./cards.js";

type Card = { name: string; front: string; back: string; id: string };
export function Flashcards() {
  const shell = useShell();
  const storage = "spark-reviews-" + shell.id;
  const [queue, setQueue] = useState<Card[]>();
  const [revealedId, reveal] = useState("");
  const reviewGeneration = React.useRef(0);
  useEffect(() => {
    let valid = true;
    const generation = reviewGeneration.current;
    async function collect() {
      const progress = JSON.parse(localStorage.getItem(storage) ?? "{}");
      const today = new Date().toLocaleDateString("sv-SE");
      const studied = Object.values(progress).filter(
        (entry: any) => entry.firstDay === today,
      ).length;
      let available = (shell.preferences.newCards ?? 20) - studied;
      const cards = [];
      const seen = new Set();
      for (const entry of shell.snapshot.entries) {
        if (!valid) {
          return;
        }
        if (!entry.tags?.includes("flashcards") || excluded(entry.name)) {
          continue;
        }
        const text =
          get().notes.get(entry.name)?.text ??
          (await api.note(entry.name)).text;
        if (!text) {
          continue;
        }
        for (const [front, back] of cardsIn(text)) {
          const bytes = new TextEncoder().encode(
            JSON.stringify([entry.name, front, back]),
          );
          const digest = await crypto.subtle.digest("SHA-256", bytes);
          const id = Array.from(new Uint8Array(digest)).join(".");
          if (seen.has(id)) {
            continue;
          }
          seen.add(id);
          if (progress[id]?.due > Date.now()) {
            continue;
          }
          if (!progress[id] && available-- <= 0) {
            continue;
          }
          cards.push({ name: entry.name, front, back, id });
        }
      }
      if (valid && generation === reviewGeneration.current) {
        setQueue((previous) => {
          const index = cards.findIndex(
            (item) => item.id === previous?.[0]?.id,
          );
          if (index > 0) {
            cards.unshift(...cards.splice(index, 1));
          }
          return cards;
        });
      }
    }
    collect().catch(notify);
    return () => {
      valid = false;
    };
  }, [
    storage,
    shell.snapshot,
    shell.preferences.excludedFolders,
    shell.preferences.newCards,
  ]);
  const card = queue?.[0];
  function grade(remembered: boolean) {
    const progress = JSON.parse(localStorage.getItem(storage) ?? "{}");
    progress[card.id] = reviewTime(
      progress[card.id],
      remembered,
      shell.preferences,
      Date.now(),
    );
    localStorage.setItem(storage, JSON.stringify(progress));
    reviewGeneration.current++;
    reveal("");
    setQueue(queue.slice(1));
  }
  if (!card) {
    return (
      <div className="empty">
        {queue
          ? t(
              "No cards due. Use #flashcards and question::answer in a note.",
              "کارتی برای مرور نیست. در یادداشت از #flashcards و پرسش::پاسخ استفاده کنید.",
            )
          : "…"}
      </div>
    );
  }
  return (
    <section key={card.id} className="study-card">
      <button onClick={() => openNote(card.name)}>
        {card.name} · {queue.length}
      </button>
      <h2 dir="auto">{card.front}</h2>
      {revealedId === card.id ? (
        <>
          <p className="study-answer" dir="auto">
            {card.back}
          </p>
          <div className="row">
            <button onClick={() => grade(false)}>{t("Again", "دوباره")}</button>
            <button className="primary" onClick={() => grade(true)}>
              {t("Remembered", "به یاد آوردم")}
            </button>
          </div>
        </>
      ) : (
        <button className="primary" onClick={() => reveal(card.id)}>
          {t("Show answer", "نمایش پاسخ")}
        </button>
      )}
    </section>
  );
}

type Comment = { id: string; text: string; done: boolean };
function commentKey(name: string) {
  return "spark-comments-" + get().id + "-" + name;
}
export function noteComments(name: string): Comment[] {
  return JSON.parse(localStorage.getItem(commentKey(name)) ?? "[]");
}
export function Comments() {
  const { active } = useShell();
  const draftKey = "draft:" + commentKey(active);
  const [draft, setDraft] = useState(
    () => localStorage.getItem(draftKey) ?? "",
  );
  function updateDraft(value: string) {
    setDraft(value);
    if (value) {
      localStorage.setItem(draftKey, value);
    } else {
      localStorage.removeItem(draftKey);
    }
  }
  const [items, setItems] = useState(() => noteComments(active));
  if (!active) {
    return (
      <div className="empty">{t("Open a note", "یک یادداشت باز کنید")}</div>
    );
  }
  function save(list: Comment[]) {
    localStorage.setItem(commentKey(active), JSON.stringify(list));
    setItems(list);
  }
  return (
    <section className="panel comments">
      <strong
        className="comments-note-title truncate"
        dir="auto"
        title={active}
      >
        {active.replace(/\.md$/i, "")}
      </strong>
      <textarea
        dir="auto"
        placeholder={t("Write a comment", "دیدگاه بنویسید")}
        value={draft}
        onChange={(event) => updateDraft(event.target.value)}
      />
      <div className="row comments-actions">
        <button
          className="primary grow"
          disabled={!draft.trim()}
          onClick={() => {
            save([
              ...items,
              { id: crypto.randomUUID(), text: draft.trim(), done: false },
            ]);
            updateDraft("");
          }}
        >
          {t("Add comment", "افزودن دیدگاه")}
        </button>
        {draft && (
          <button className="outline" onClick={() => updateDraft("")}>
            {t("Discard draft", "حذف پیش‌نویس")}
          </button>
        )}
      </div>
      {!items.length && (
        <p className="panel-empty">
          {t(
            "No comments on this note yet.",
            "هنوز دیدگاهی برای این یادداشت ثبت نشده است.",
          )}
        </p>
      )}
      {items.map((item) => (
        <article
          key={item.id}
          className={"comment-card" + (item.done ? " resolved" : "")}
        >
          <p dir="auto">{item.text}</p>
          <div className="comment-card-actions">
            <button
              onClick={() =>
                save(
                  items.map((entry) =>
                    entry === item ? { ...entry, done: !entry.done } : entry,
                  ),
                )
              }
            >
              {item.done ? t("Reopen", "بازگشایی") : t("Resolve", "حل شد")}
            </button>
            <button
              className="danger"
              onClick={() => save(items.filter((entry) => entry !== item))}
            >
              {t("Delete", "حذف")}
            </button>
          </div>
        </article>
      ))}
    </section>
  );
}
