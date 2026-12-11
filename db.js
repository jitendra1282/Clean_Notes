import { PAPER_WIDTH, PAPER_HEIGHT, TEXT_SIZES } from "./attachments.js";

const STORES = ["folders", "notes", "pages", "meta"];
const DATABASE = `clean-notes:${new URL("./", import.meta.url).pathname}`;
const BACKUP_FORMAT = "clean-notes";
const BACKUP_VERSION = 3;
const INK_SAVE_DELAY = 1000;

export const TEMPLATES = Object.freeze({
  plain: "Plain",
  ruled: "Ruled",
  dots: "Dot Grid",
  cornell: "Cornell / Short-Notes",
});

export const DEFAULT_SETTINGS = Object.freeze({
  id: "workspace",
  template: "dots",
  dark: false,
  pencil: false,
  folderId: null,
  noteId: null,
  pageIndex: 0,
});

export function newId() {
  return [...crypto.getRandomValues(new Uint8Array(16))]
    .map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export function newPage(template) {
  return { id: newId(), template, strokes: [], items: [], undo: [], redo: [] };
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function openDatabase(seed) {
  const request = indexedDB.open(DATABASE, 1);
  request.onupgradeneeded = () => {
    const initial = seed();
    for (const name of STORES) {
      const store = request.result.createObjectStore(name, { keyPath: "id" });
      for (const value of initial[name]) store.add(value);
    }
  };
  return requestResult(request);
}

export function put(store, value) {
  return { store, id: value.id, value };
}

export function remove(store, id) {
  return { store, id, value: null };
}

export class Library {
  constructor(database, onStatus) {
    this.database = database;
    this.onStatus = onStatus;
    this.pending = new Map();
    this.saving = false;
    this.drawing = false;
    this.saveTimer = 0;
  }

  static async open(onStatus, seed) {
    const database = await openDatabase(seed);
    database.onversionchange = () => database.close();
    return new Library(database, onStatus);
  }

  async read(store, id) {
    const key = `${store}:${id}`;
    if (this.pending.has(key)) return this.pending.get(key).value;
    const value = await requestResult(this.database.transaction(store).objectStore(store).get(id));
    return this.pending.has(key) ? this.pending.get(key).value : value;
  }

  async snapshot(stores, keys = {}) {
    const transaction = this.database.transaction(stores, "readonly");
    const records = await Promise.all(stores.map(name => {
      const store = transaction.objectStore(name);
      const ids = keys[name];
      return ids ? Promise.all([...ids].map(id => requestResult(store.get(id)))) : requestResult(store.getAll());
    }));
    return Object.fromEntries(stores.map((name, index) => {
      const ids = keys[name];
      const map = new Map(records[index].filter(Boolean).map(record => [record.id, record]));
      for (const change of this.pending.values()) {
        if (change.store !== name || (ids && !ids.has(change.id))) continue;
        if (change.value) map.set(change.id, structuredClone(change.value));
        else map.delete(change.id);
      }
      return [name, [...map.values()]];
    }));
  }

  save(changes) {
    const wasEmpty = !this.pending.size;
    for (const change of changes) this.pending.set(`${change.store}:${change.id}`, change);
    if (this.drawing || this.saveTimer) {
      if (wasEmpty && this.pending.size) this.onStatus("pending");
    } else {
      void this.flush();
    }
  }

  beginInk() {
    this.drawing = true;
    clearTimeout(this.saveTimer);
    this.saveTimer = 0;
  }

  endInk() {
    this.drawing = false;
    if (!this.pending.size) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = 0;
      void this.flush();
    }, INK_SAVE_DELAY);
  }

  flushNow() {
    clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    return this.flush();
  }

  async flush() {
    if (this.saving || this.drawing || this.saveTimer || !this.pending.size) return;
    this.saving = true;
    this.onStatus("saving");
    try {
      // A stroke can begin while an earlier transaction is still completing.
      while (!this.drawing && !this.saveTimer && this.pending.size) {
        const batch = [...this.pending];
        await this.write(batch.map(([, change]) => change));
        for (const [key, change] of batch) {
          if (this.pending.get(key) === change) this.pending.delete(key);
        }
      }
      this.onStatus(this.pending.size ? "pending" : "saved");
    } catch (error) {
      this.onStatus("error", error);
    } finally {
      this.saving = false;
    }
  }

  write(changes) {
    return new Promise((resolve, reject) => {
      const stores = [...new Set(changes.map(change => change.store))];
      let transaction;
      try {
        transaction = this.database.transaction(stores, "readwrite", { durability: "strict" });
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
        transaction = this.database.transaction(stores, "readwrite");
      }
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error || new Error("IndexedDB write aborted"));
      try {
        for (const { store, id, value } of changes) {
          const records = transaction.objectStore(store);
          if (value) records.put(value);
          else records.delete(id);
        }
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    });
  }
}

export async function makeBackup(library) {
  const { folders, notes, pages } = await library.snapshot(["folders", "notes", "pages"]);
  const pageIds = new Set(notes.flatMap(note => note.pageIds));
  return backupDocument(folders, notes, pages.filter(page => pageIds.has(page.id)));
}

export function backupDocument(folders, notes, pages) {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    folders,
    notes,
    pages,
  };
}

const isId = value => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
const isName = value => typeof value === "string" && value.trim().length > 0 && value.length <= 120;
const isTemplate = value => typeof value === "string" && Object.hasOwn(TEMPLATES, value);
const isTimestamp = value => Number.isFinite(value) && value >= 0 && value <= 8.64e15;
const isPoint = point => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite)
  && point[0] >= 0 && point[0] <= PAPER_WIDTH && point[1] >= 0 && point[1] <= PAPER_HEIGHT && point[2] >= 0 && point[2] <= 1;

const isColor = color => typeof color === "string" && (color === "ink" || /^#[\da-f]{6}$/i.test(color));

function isStroke(stroke) {
  return stroke && isColor(stroke.color)
    && Number.isFinite(stroke.width) && stroke.width > 0 && stroke.width <= 30
    && (stroke.order === undefined || (Number.isSafeInteger(stroke.order) && stroke.order > 0))
    && (stroke.group === undefined || (isId(stroke.group) && stroke.order !== undefined))
    && Array.isArray(stroke.points) && stroke.points.length > 0 && stroke.points.every(isPoint);
}

function isPosition(item) {
  return item && [item.x, item.y, item.width].every(Number.isFinite)
    && item.x >= 0 && item.y >= 0 && item.width > 0 && item.x + item.width <= PAPER_WIDTH + .001
    && item.y <= PAPER_HEIGHT;
}

function isImageLayout(item) {
  return isPosition(item) && Number.isFinite(item.height) && item.height > 0
    && item.y + item.height <= PAPER_HEIGHT + .001;
}

function isItem(item) {
  if (!isPosition(item) || !isId(item.id)) return false;
  if (item.type === "text") {
    return typeof item.text === "string" && Object.hasOwn(TEXT_SIZES, item.size) && isColor(item.color)
      && (item.fontSize === undefined || item.fontSize === TEXT_SIZES[item.size])
      && (item.height === undefined || isImageLayout(item));
  }
  return item.type === "image" && isImageLayout(item) && typeof item.src === "string"
    && item.src.length <= 1400000 && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(item.src);
}

function isHistory(history) {
  return Array.isArray(history) && history.every(action => {
    if (!action) return false;
    if (action.target === "stroke-group") return isId(action.id);
    if (action.target === "image-layout") {
      return isId(action.id) && [action.before, action.after].every(isImageLayout);
    }
    return (action.target === undefined || action.target === "items")
      && [action.added, action.removed].every(list => Array.isArray(list) && list.every(entry => entry
        && Number.isSafeInteger(entry.index) && entry.index >= 0
        && (action.target === "items" ? isItem(entry.item) : isStroke(entry.stroke))));
  });
}

const isMap = value => value && typeof value === "object" && !Array.isArray(value);

function isSplitStrokeMap(record) {
  if (record.splitStrokes === undefined) return true;
  return isMap(record.splitStrokes) && Object.entries(record.splitStrokes).every(([id, strokes]) =>
    isId(id) && Array.isArray(strokes) && strokes.length > 0
    && strokes.every(stroke => isStroke(stroke) && stroke.group === id && stroke.order <= record.strokeOrder));
}

function isStrokeGroupMap(note) {
  if (note.strokeGroups === undefined) return true;
  return isMap(note.strokeGroups) && Object.entries(note.strokeGroups).every(([id, group]) =>
    isId(id) && isMap(group) && Array.isArray(group.pageIds) && group.pageIds.length > 0
    && new Set(group.pageIds).size === group.pageIds.length
    && group.pageIds.every(id => note.pageIds.includes(id))
    && (group.undone === undefined || typeof group.undone === "boolean")
    && (group.discarded === undefined || typeof group.discarded === "boolean"));
}

export function parseBackup(text) {
  const invalid = () => new Error("This file is not a valid Clean Notes backup.");
  let backup;
  try {
    backup = JSON.parse(text);
  } catch {
    throw invalid();
  }
  if (backup?.format !== BACKUP_FORMAT || ![1, 2, BACKUP_VERSION].includes(backup.version)) throw invalid();

  const { folders, notes, pages } = backup;
  if (!Array.isArray(folders) || !Array.isArray(notes) || !Array.isArray(pages)) throw invalid();
  if (!folders.every(folder => folder && isId(folder.id) && isName(folder.name))) throw invalid();
  const folderIds = new Set(folders.map(folder => folder.id));
  if (folderIds.size !== folders.length) throw invalid();

  if (!pages.every(page => page && isId(page.id) && isTemplate(page.template)
    && (page.items === undefined || (Array.isArray(page.items) && page.items.every(isItem)
      && new Set(page.items.map(item => item.id)).size === page.items.length))
    && (page.strokeOrder === undefined || (Number.isSafeInteger(page.strokeOrder) && page.strokeOrder >= 0))
    && Array.isArray(page.strokes) && page.strokes.every(isStroke) && isSplitStrokeMap(page)
    && isHistory(page.undo) && isHistory(page.redo))) throw invalid();
  const pageIds = new Set(pages.map(page => page.id));
  if (pageIds.size !== pages.length) throw invalid();

  if (!notes.every(note => note && isId(note.id) && isName(note.title)
    && (note.template === undefined || isTemplate(note.template))
    && (note.folderId === null || folderIds.has(note.folderId)) && isTimestamp(note.modified)
    && Array.isArray(note.pageIds) && note.pageIds.length && note.pageIds.every(id => pageIds.has(id))
    && isStrokeGroupMap(note))) throw invalid();
  if (new Set(notes.map(note => note.id)).size !== notes.length) throw invalid();
  const referenced = notes.flatMap(note => note.pageIds);
  if (referenced.length !== pageIds.size || new Set(referenced).size !== pageIds.size) throw invalid();

  return { folders, notes, pages };
}
