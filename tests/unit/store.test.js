import { it, expect, vi, afterEach } from "vitest";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});
async function fixture() {
  const api = {
    note: vi.fn(async (name) => ({
      vault: "one",
      name,
      text: "a\r\nb\r\n# Target",
      revision: "original",
    })),
    save: vi.fn(async () => ({ revision: "new" })),
    layout: vi.fn(),
    close: vi.fn(),
    pickVault: vi.fn(),
    vault: vi.fn(async (root) => ({ root })),
  };
  vi.stubGlobal("window", {
    spark: api,
    setTimeout: () => 1,
    clearTimeout: vi.fn(),
  });
  const store = await import("../../src/renderer/store");
  store.refresh({
    root: "one",
    snapshot: { entries: [{ name: "Test.md" }], edges: [] },
  });
  await store.openNote("Test.md");
  return { api, store, note: store.active() };
}
it("keeps failed edits for retry and uses editor coordinates for line and heading jumps", async () => {
  const { api, store, note } = await fixture();
  for (const path of ["Test.md:3", "Test.md#Target"]) {
    await store.follow(path);
    expect(note.jump.offset).toBe(4);
  }
  store.edit(note, "changed");
  api.save.mockRejectedValueOnce(Error("Disk full"));
  await expect(store.flush(note)).rejects.toThrow("Disk full");
  expect(note.saveError).toContain("Disk full");
  expect(note.dirty).toBe(true);
  await store.flush(note);
  expect(note.dirty).toBe(false);
  expect(note.saveError).toBeUndefined();
});
it("retains the active vault and flushes edits made while picking another vault", async () => {
  const { api, store, note } = await fixture();
  await store.switchVault("one");
  api.pickVault.mockResolvedValueOnce("one");
  await store.switchVault();
  expect(store.active()).toBe(note);
  expect(api.vault).not.toHaveBeenCalled();
  api.pickVault.mockImplementationOnce(async () => {
    store.edit(note, "last edit");
    return "two";
  });
  await store.switchVault();
  expect(api.save).toHaveBeenCalledWith({
    vault: "one",
    name: "Test.md",
    text: "last edit",
    revision: "original",
  });
  expect(api.save.mock.invocationCallOrder[0]).toBeLessThan(
    api.vault.mock.invocationCallOrder[0],
  );
  expect(store.get().root).toBe("two");
  note.dirty = true;
  await expect(store.flush(note)).rejects.toThrow("changed");
  expect(api.save).toHaveBeenCalledTimes(1);
});

it("locks edits through the final layout write, closes once, and unlocks after failure", async () => {
  const { api, store, note } = await fixture();
  store.edit(note, "last edit");
  api.save.mockRejectedValueOnce(Error("Disk full"));
  await expect(store.closeWorkspace()).rejects.toThrow("Disk full");
  expect(store.get().switching).toBe(false);
  expect(api.close).not.toHaveBeenCalled();
  api.layout.mockImplementationOnce(async () => {
    expect(store.get().switching).toBe(true);
    store.edit(note, "blocked input");
    await store.closeWorkspace();
  });
  await store.closeWorkspace();
  expect(api.close).toHaveBeenCalledTimes(1);
  expect(note.text).toBe("last edit");
  expect(note.dirty).toBe(false);
});

it("releases a closed tab after saving but retains failed edits and reopened tabs", async () => {
  const { api, store, note } = await fixture();
  store.panels.note = vi.fn();
  store.edit(note, "draft");
  api.save.mockRejectedValueOnce(Error("Disk full"));
  await expect(store.releaseClosedNote(note, () => false)).rejects.toThrow();
  expect(store.get().notes.get(note.name)).toBe(note);
  expect(store.panels.note).toHaveBeenCalledWith(note.name);
  let open = false;
  api.save.mockImplementationOnce(async () => {
    open = true;
    return { revision: "saved" };
  });
  await store.releaseClosedNote(note, () => open);
  expect(store.get().notes.get(note.name)).toBe(note);
  await store.releaseClosedNote(note, () => false);
  expect(store.get().notes.size).toBe(0);
  await store.closeWorkspace();
  expect(api.close).toHaveBeenCalledTimes(1);
});

it("keeps newer native edits dirty when switching documents during an active save", async () => {
  let resolveFirst;
  const firstDoc = {
    format: "spark",
    version: 3,
    id: "doc-a",
    blocks: [],
    trailing: "v1",
  };
  const secondDoc = { ...firstDoc, trailing: "v2" };
  const api = {
    note: vi.fn(async (name) => ({
      vault: "one",
      name,
      text: name === "A.md" ? "v0" : "other",
      nativeDocument:
        name === "A.md"
          ? { ...firstDoc, trailing: "v0" }
          : {
              format: "spark",
              version: 3,
              id: "doc-b",
              blocks: [],
              trailing: "other",
            },
      revision: name === "A.md" ? "rev-0" : "rev-b",
    })),
    save: vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce({ revision: "rev-2" }),
    layout: vi.fn(),
    close: vi.fn(),
    pickVault: vi.fn(),
    vault: vi.fn(async (root) => ({ root })),
  };
  vi.stubGlobal("window", {
    spark: api,
    setTimeout: () => 1,
    clearTimeout: vi.fn(),
  });
  const store = await import("../../src/renderer/store");
  store.refresh({
    root: "one",
    snapshot: { entries: [{ name: "A.md" }, { name: "B.md" }], edges: [] },
  });
  await store.openNote("A.md");
  const noteA = store.active();
  noteA.nativeDocument = firstDoc;
  store.edit(noteA, "v1");
  const firstFlush = store.flush(noteA);

  // While the first save is still in flight, edit A again and switch to B.
  noteA.nativeDocument = secondDoc;
  store.edit(noteA, "v2");
  await store.openNote("B.md");
  expect(store.get().active).toBe("B.md");

  resolveFirst({ revision: "rev-1" });
  await firstFlush;
  expect(noteA.revision).toBe("rev-1");
  expect(noteA.dirty).toBe(true);

  await store.flush(noteA);
  expect(noteA.revision).toBe("rev-2");
  expect(noteA.dirty).toBe(false);
  expect(api.save).toHaveBeenNthCalledWith(2, {
    vault: "one",
    name: "A.md",
    text: "v2",
    revision: "rev-1",
    nativeSnapshot: secondDoc,
  });
});

it("flushes registered synchronous widget draft flushers before closing, switching vaults, or closing a tab", async () => {
  const { api, store, note } = await fixture();
  const host = { isConnected: true };
  const otherHost = { isConnected: true };
  const scope = { contains: (el) => el === host };

  let flushed = 0;
  let otherFlushed = 0;
  const unreg = store.registerWidgetFlusher(host, () => {
    flushed++;
    store.edit(note, "$$\nE=mc^2\n$$");
  });
  const unregOther = store.registerWidgetFlusher(otherHost, () => {
    otherFlushed++;
  });

  // Scoped flush only invokes flushers inside the closing editor scope.
  store.finishWidgetEdit(scope);
  expect(flushed).toBe(1);
  expect(otherFlushed).toBe(0);
  expect(note.text).toBe("$$\nE=mc^2\n$$");
  expect(note.dirty).toBe(true);

  // Unregistering (e.g. on Escape cancel) prevents subsequent flush on close.
  unreg();
  unregOther();
  await store.closeWorkspace();
  expect(flushed).toBe(1);
  expect(api.save).toHaveBeenCalledWith({
    vault: "one",
    name: "Test.md",
    text: "$$\nE=mc^2\n$$",
    revision: "original",
  });
  expect(api.close).toHaveBeenCalledTimes(1);
});

it("does not flush unrelated open editors when releaseClosedNote closes another tab", async () => {
  const { store } = await fixture();
  await store.openNote("A.md");
  await store.openNote("B.md");
  const noteA = store.get().notes.get("A.md");
  const noteB = store.get().notes.get("B.md");

  const hostA = { isConnected: true };
  const hostB = { isConnected: true };
  const scopeB = { contains: (el) => el === hostB };

  let flushedA = 0;
  let flushedB = 0;
  const unregA = store.registerWidgetFlusher(hostA, () => {
    flushedA++;
    store.edit(noteA, "$$\nE=mc^2\n$$");
  });
  const unregB = store.registerWidgetFlusher(hostB, () => {
    flushedB++;
  });

  await store.releaseClosedNote(noteB, () => false, scopeB);
  expect(flushedB).toBe(1);
  expect(flushedA).toBe(0);
  expect(noteA.dirty).toBeFalsy();
  unregA();
  unregB();
});

it("tracks and clears widget flusher registrations on teardown without retaining detached hosts", async () => {
  const { store } = await fixture();
  expect(typeof store.activeWidgetFlusherCount).toBe("function");
  expect(typeof store.clearWidgetFlushers).toBe("function");

  const hostA = { isConnected: true };
  const hostB = { isConnected: true };
  const scopeA = { contains: (el) => el === hostA };

  let calledA = 0;
  let calledB = 0;
  store.registerWidgetFlusher(hostA, () => {
    calledA++;
  });
  const unregB = store.registerWidgetFlusher(hostB, () => {
    calledB++;
  });
  expect(store.activeWidgetFlusherCount()).toBe(2);

  // Clearing a destroyed editor's scope drops registrations without committing drafts.
  store.clearWidgetFlushers(scopeA);
  expect(calledA).toBe(0);
  expect(store.activeWidgetFlusherCount()).toBe(1);

  unregB();
  expect(calledB).toBe(0);
  expect(store.activeWidgetFlusherCount()).toBe(0);
});

it("keeps the workspace open and retries if a draft cannot commit safely", async () => {
  const { api, store, note } = await fixture();
  const host = { isConnected: true };
  let blocked = true;
  const unregister = store.registerWidgetFlusher(host, () => {
    if (blocked) {
      throw Error("Draft target changed");
    }
    store.edit(note, "Recovered draft");
    unregister();
  });

  await expect(store.closeWorkspace()).rejects.toThrow("Draft target changed");
  await expect(store.switchVault("two")).rejects.toThrow(
    "Draft target changed",
  );
  expect(api.close).not.toHaveBeenCalled();
  expect(api.vault).not.toHaveBeenCalled();
  expect(store.get().switching).toBeFalsy();
  expect(store.activeWidgetFlusherCount()).toBe(1);

  blocked = false;
  await store.closeWorkspace();
  expect(api.save).toHaveBeenCalledWith(
    expect.objectContaining({ name: note.name, text: "Recovered draft" }),
  );
  expect(api.close).toHaveBeenCalledTimes(1);
});

it("flushes edits and resets shell state when leaving a vault for the vault hub", async () => {
  const { api, store, note } = await fixture();
  api.closeVault = vi.fn(async () => ({
    root: undefined,
    vaults: ["one"],
    vaultItems: [{ path: "one", name: "one", exists: true, format: "spark" }],
  }));
  store.edit(note, "before leaving");
  await store.leaveVault();
  expect(api.save).toHaveBeenCalledWith({
    vault: "one",
    name: "Test.md",
    text: "before leaving",
    revision: "original",
  });
  expect(api.layout).toHaveBeenCalledTimes(1);
  expect(api.closeVault).toHaveBeenCalledTimes(1);
  expect(store.get().root).toBe("");
  expect(store.get().notes.size).toBe(0);
  expect(store.get().switching).toBe(false);
  expect(store.get().vaultItems).toHaveLength(1);
});

it("tracks per-note modifiedAt across open and save without changing on reads", async () => {
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const path = await import("node:path");
  const { readDocumentFile, save } = await import("../../src/main/files.js");
  const { importDocument } = await import("../../src/core/document.js");

  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "spark-mtime-"));
  try {
    const vault = path.join(temp, "vault");
    const history = path.join(temp, "history");
    await fs.mkdir(vault);
    const file = path.join(vault, "Article.md.spark");
    await fs.writeFile(file, importDocument("# Title\n\nBody"));

    const fixedTime = new Date("2026-12-30T10:00:00Z");
    await fs.utimes(file, fixedTime, fixedTime);

    const firstRead = await readDocumentFile(file, true);
    const secondRead = await readDocumentFile(file, true);
    expect(firstRead.modifiedAt).toBe(secondRead.modifiedAt);
    expect(Math.abs(firstRead.modifiedAt - fixedTime.getTime())).toBeLessThan(
      1000,
    );

    const saved = await save(
      vault,
      history,
      {
        name: "Article.md",
        text: "# Title\n\nUpdated body",
        revision: (await import("../../src/main/files.js")).digest(firstRead.raw),
      },
      false,
      true,
    );
    expect(saved.modifiedAt).toBeGreaterThan(firstRead.modifiedAt);
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
});
