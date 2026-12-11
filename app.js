import {
  DEFAULT_SETTINGS, Library, TEMPLATES, backupDocument, makeBackup, newId, newPage, parseBackup, put, remove,
} from "./db.js";
import { MAX_ZOOM, MIN_ZOOM, PaperCanvas, renderPageImage } from "./canvas.js";
import { PAPER_HEIGHT, PAPER_WIDTH, clipboardImage, compressImage, fitTextBox, itemHeight } from "./attachments.js";
import { createNotePDF } from "./pdf.js";
import { starterLibrary } from "./starter.js";
import { zipFiles } from "./zip.js";

const $ = id => document.getElementById(id);
const PORTRAIT_DRAWER = "(max-width: 900px) and (orientation: portrait)";
const SMALL_SCREEN = matchMedia(`(max-width: 760px), ${PORTRAIT_DRAWER}`);
const SVG_NS = "http://www.w3.org/2000/svg";
const HISTORY_LIMIT = 100;
const LIBRARY_EXPORT_TITLE = "Jitendra's Clean Notes";
const EDITABLE_TEXT = "textarea:not([readonly], :disabled), input:is([type=text], [type=search], :not([type])):not([readonly], :disabled)";
const SUBJECT_COLORS = ["#4f6dda", "#8159c6", "#19866f", "#ae6f26"];
const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const toolButtons = [...document.querySelectorAll("[data-tool]")];
const swatches = [...document.querySelectorAll("[data-color]")];
const nibs = [...document.querySelectorAll("[data-width]")];

let library;
let settings = { ...DEFAULT_SETTINGS };
let folders = [];
let notes = [];
let activeNote = null;
let page = null;
let notePages = [];
let pageRequest = 0;
let openingPages = null;
let tool = "pen";
let previousTool = tool;
let color = "ink";
let width = 1;
let menuAnchor = null;
let resolveDialog;
let toastTimer;
let printURLs = [];
let internalClipboard;
let clipboardPNG;
let imageTarget;
let preparedExport;
let preparingExport = false;
let textEditor;
let sidebarClosed = SMALL_SCREEN.matches;

const paper = new PaperCanvas($("viewport"), {
  edit: editStrokes,
  beginInk: () => library?.beginInk(),
  endInk: () => library?.endInk(),
  penStroke: editPenStroke,
  overflowPage: appendOverflowPage,
  focus: focusPage,
  deleteButton: pageDeleteButton,
  moveIcon: () => icon("move"),
  imageIcon: () => icon("image"),
  resumeDrawing,
  changeText: changeTextBox,
  textOverflow: () => toast("This text is too long for one page. Shorten it or choose a smaller font."),
  moveItem,
  zoom: factor => {
    $("zoom").querySelector("span").textContent = `${Math.round(factor * 100)}%`;
    $("zoom-out").disabled = factor <= MIN_ZOOM;
    $("zoom-in").disabled = factor >= MAX_ZOOM;
  },
});

function element(tag, className, caption) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (caption !== undefined) node.textContent = caption;
  return node;
}

function icon(name) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

function setSidebar(closed) {
  const moveFocus = closed && $("sidebar").contains(document.activeElement);
  sidebarClosed = closed;
  $("app").classList.toggle("sidebar-closed", closed);
  $("sidebar-toggle").setAttribute("aria-expanded", String(!closed));
  $("sidebar").inert = closed;
  if (moveFocus) $("sidebar-toggle").focus();
}

function slidePaperToolbar(collapsed) {
  const panel = $("paper-rail-panel");
  const arrow = $("paper-slide");
  if (collapsed && panel.contains(document.activeElement)) arrow.focus({ preventScroll: true });
  panel.inert = collapsed;
  $("paper-rail").classList.toggle("collapsed", collapsed);
  $("paper-corner-exit").hidden = !paper.fullScreen || !collapsed;
  const label = collapsed ? "Show drawing tools" : "Hide drawing tools";
  arrow.setAttribute("aria-expanded", String(!collapsed));
  arrow.setAttribute("aria-label", label);
  arrow.title = label;
}

function setPaperMode(active) {
  if (active === paper.fullScreen || (active && !page)) return;
  closeMenu();
  paper.finish();
  paper.setFullScreen(active, () => {
    $("app").classList.toggle("paper-mode", active);
    $("paper-mode").setAttribute("aria-pressed", String(active));
    $("paper-rail").hidden = !active;
    if (active) $("paper-rail-panel").prepend($("drawing-toolbar"));
    else $("standard-toolbar").append($("drawing-toolbar"));
    slidePaperToolbar(false);
  });
  if (active) $("viewport").focus({ preventScroll: true });
  else if (page) $("paper-mode").focus({ preventScroll: true });
}

function preventPaperSelection(event) {
  const target = event.target instanceof Element ? event.target : event.target?.parentElement;
  if (!target?.isContentEditable && !target?.closest(EDITABLE_TEXT)) event.preventDefault();
}

function setSaveStatus(state, error) {
  $("save-status").dataset.state = state;
  $("save-label").textContent = {
    saved: "Saved locally", pending: "Changes pending", saving: "Saving…", error: "Save failed",
  }[state];
  $("save-status").title = error ? "Export a backup to keep unsaved edits. Saving retries on the next edit." : "";
  if (error) console.error("IndexedDB save failed", error);
}

function toast(message, undo) {
  clearTimeout(toastTimer);
  const notification = $("toast");
  notification.replaceChildren(element("span", null, message));
  if (undo) {
    const button = element("button", "toast-action", "Undo");
    button.type = "button";
    button.onclick = () => {
      clearTimeout(toastTimer);
      notification.hidden = true;
      void undo().catch(report);
    };
    notification.append(button);
  }
  notification.hidden = false;
  toastTimer = setTimeout(() => { notification.hidden = true; }, undo ? 4000 : 3800);
}

function report(error) {
  console.error(error);
  toast(error.message || "The operation could not be completed.");
}

function saveSelection(changes = []) {
  library.save([...changes, put("meta", { ...settings })]);
}

function folderName(id) {
  return folders.find(folder => folder.id === id)?.name || "Unfiled";
}

function dateLabel(timestamp) {
  const date = new Date(timestamp);
  return date.toDateString() === new Date().toDateString() ? "Today" : dateFormat.format(date);
}

function matchingNotes() {
  const query = $("search").value.trim().toLocaleLowerCase();
  return notes.filter(note => (settings.folderId === null || note.folderId === settings.folderId)
    && note.title.toLocaleLowerCase().includes(query)).sort((a, b) => b.modified - a.modified);
}

function optionsButton(label, action) {
  const button = element("button", "icon-button row-options");
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  button.append(icon("more"));
  button.onclick = () => action(button);
  return button;
}

function renderLibrary() {
  const folderContainer = $("folders");
  const counts = new Map();
  for (const note of notes) counts.set(note.folderId, (counts.get(note.folderId) || 0) + 1);
  $("all-count").textContent = notes.length;
  $("all-notes").setAttribute("aria-pressed", String(settings.folderId === null));

  folderContainer.replaceChildren(...folders.map((folder, index) => {
    const row = element("div", "folder-row");
    const button = element("button", "folder-button");
    button.type = "button";
    button.setAttribute("aria-pressed", String(settings.folderId === folder.id));
    button.style.setProperty("--folder-color", SUBJECT_COLORS[index % SUBJECT_COLORS.length]);
    button.append(icon("folder"), element("span", "folder-name", folder.name),
      element("span", "count", counts.get(folder.id) || 0));
    button.onclick = () => selectFolder(folder.id);
    row.append(button, optionsButton(`Options for ${folder.name}`, anchor => folderMenu(anchor, folder)));
    return row;
  }));

  const displayed = matchingNotes();
  const searching = $("search").value.trim();
  $("notes-heading").textContent = searching ? "Search results" : settings.folderId ? "Notes" : "Recent notes";
  $("notes").replaceChildren(...displayed.map(note => {
    const row = element("div", "note-row");
    const button = element("button", "note-button");
    button.type = "button";
    button.setAttribute("aria-current", String(note.id === activeNote?.id));
    const captions = element("span", "note-button-text");
    captions.append(element("span", "note-name", note.title),
      element("span", "note-meta", `${dateLabel(note.modified)} · ${note.pageIds.length} ${note.pageIds.length === 1 ? "page" : "pages"}`));
    button.append(icon("file"), captions);
    button.onclick = () => {
      if (SMALL_SCREEN.matches) setSidebar(true);
      if (note.id !== activeNote?.id) void openNote(note);
    };
    row.append(button, optionsButton(`Options for ${note.title}`, anchor => noteMenu(anchor, note)));
    return row;
  }));
  if (!displayed.length) {
    $("notes").append(element("p", "sidebar-message", searching ? "No matching titles." : "No notes here yet."));
  }
}

function renderHeader() {
  $("note-title").textContent = activeNote?.title || "Clean Notes";
  $("crumb-folder").hidden = $("crumb-arrow").hidden = !activeNote;
  $("crumb-folder").textContent = activeNote ? folderName(activeNote.folderId) : "";
  $("note-menu").disabled = !activeNote;
  $("paper-mode").disabled = !page;
  renderExportControls();
  $("pencil-only").setAttribute("aria-checked", String(settings.pencil));
  document.title = activeNote ? `${activeNote.title} · Clean Notes` : "Clean Notes";
}

function renderPageControls() {
  if (!activeNote || !page) return;
  const total = activeNote.pageIds.length;
  const index = settings.pageIndex;
  $("page-label").textContent = `Page ${index + 1} of ${total}`;
  const pageSelect = $("page-select");
  if (pageSelect.options.length !== total) {
    pageSelect.replaceChildren(...Array.from({ length: total }, (_, i) => new Option(`Page ${i + 1}`, i)));
  }
  pageSelect.value = index;
  $("previous-page").disabled = index === 0;
  $("next-page").disabled = index === total - 1;
  $("delete-current-page").disabled = total <= 1;
  $("delete-current-page").title = total > 1 ? "Delete current page" : "Keep at least one page";
  $("template-label").textContent = TEMPLATES[page.template];
  $("templates").setAttribute("aria-label", `Paper template: ${TEMPLATES[page.template]}`);
  $("templates").title = TEMPLATES[page.template];
  $("undo").disabled = historyIndex(activeNote, page, true) < 0;
  $("redo").disabled = historyIndex(activeNote, page, false) < 0;
  $("clear").disabled = !page.strokes.length;
}

function chooseTool(next) {
  if (next === "select") {
    if (tool === "select") next = previousTool;
    else previousTool = tool;
  }
  tool = next;
  renderTools();
}

function resumeDrawing() {
  if (tool === "select") chooseTool(previousTool);
}

function renderTools() {
  for (const button of toolButtons) button.setAttribute("aria-pressed", String(button.dataset.tool === tool));
  for (const button of swatches) {
    const neutral = button.dataset.color === "ink";
    if (neutral) {
      button.title = settings.dark ? "Chalk White" : "Ink Black";
      button.setAttribute("aria-label", button.title);
    }
    button.setAttribute("aria-pressed", String(button.dataset.color === color));
  }
  for (const button of nibs) button.setAttribute("aria-pressed", String(Number(button.dataset.width) === width));
  $("dark-paper").setAttribute("aria-pressed", String(settings.dark));
  $("dark-paper").replaceChildren(icon(settings.dark ? "sun" : "moon"));
  $("editor").classList.toggle("dark", settings.dark);
  $("pencil-only").setAttribute("aria-checked", String(settings.pencil));
  paper.setTheme(settings.dark);
  paper.setTool(tool, color, width, settings.pencil);
}

function showEmpty(title = "Select a note", message = "Open a note from the sidebar or create a new one.") {
  setPaperMode(false);
  $("editor").hidden = true;
  $("empty-workspace").hidden = false;
  $("empty-title").textContent = title;
  $("empty-message").textContent = message;
  $("empty-new").hidden = !library;
}

async function openNote(note, index = 0, loadedPages = null) {
  if (!paper.finishText()) return;
  paper.finish();
  const request = ++pageRequest;
  openingPages = null;
  activeNote = note;
  page = null;
  notePages = [];
  settings.noteId = note?.id || null;
  settings.pageIndex = note ? Math.max(0, Math.min(index, note.pageIds.length - 1)) : 0;
  const initialIndex = settings.pageIndex;
  renderHeader();
  renderLibrary();

  if (!note) {
    paper.showPages([]);
    showEmpty();
    saveSelection();
    return;
  }
  if (!loadedPages) {
    showEmpty("Opening note…", "");
    openingPages = readNotePages(note);
  }
  try {
    const records = loadedPages || await openingPages;
    if (request !== pageRequest) return;
    notePages = records;
    for (const record of records) record.items ??= [];
    page = records[initialIndex];
    $("empty-workspace").hidden = true;
    $("editor").hidden = false;
    paper.showPages(records, initialIndex);
    renderHeader();
    renderPageControls();
    saveSelection();
  } catch (error) {
    if (request !== pageRequest) return;
    paper.showPages([]);
    showEmpty("Could not open this note", error.message);
    report(error);
  } finally {
    if (request === pageRequest) openingPages = null;
  }
}

function selectFolder(id) {
  if (!library) return;
  settings.folderId = id;
  const filtered = matchingNotes();
  if ((!activeNote || (id && activeNote.folderId !== id))) {
    void openNote(filtered[0] || null);
  } else {
    saveSelection();
    renderLibrary();
  }
}

function focusPage(record) {
  const index = notePages.indexOf(record);
  if (index < 0 || record === page) return;
  page = record;
  settings.pageIndex = index;
  renderPageControls();
  saveSelection();
}

function changePage(index) {
  if (!page || !notePages[index] || !paper.finishText()) return;
  paper.finish();
  paper.select(null);
  paper.goTo(index);
}

function registerPageChanges(note, edits, blank = null) {
  const top = matchingNotes()[0];
  note.modified = Date.now();
  const changes = [put("notes", note), ...edits.map(({ record }) => put("pages", record))];
  if (blank) changes.push(put("pages", blank));
  library.save(changes);
  if (note === activeNote) {
    for (const { record, strokes } of edits) paper.updatePage(record, strokes);
    if (blank || edits.some(edit => edit.record === page)) renderPageControls();
  }
  if (blank || top?.id !== note.id) renderLibrary();
}

function registerActivity(note, record, { stroke, addedContent = false } = {}) {
  const blank = addedContent && note.pageIds.at(-1) === record.id ? addBlankPage(note, record.template) : null;
  registerPageChanges(note, [{ record, strokes: stroke ? [stroke] : undefined }], blank);
}

function applyHistory(entries, insert, deleted) {
  for (let index = deleted.length - 1; index >= 0; index--) entries.splice(deleted[index].index, 1);
  for (const entry of insert) entries.splice(entry.index, 0, entry.stroke ?? entry.item);
}

function pushPageHistory(note, record, action) {
  for (const previous of record.redo) {
    if (previous.target !== "stroke-group") continue;
    const group = note.strokeGroups?.[previous.id];
    if (group?.undone) group.discarded = true;
  }
  record.undo.push(action);
  if (record.undo.length > HISTORY_LIMIT) record.undo.shift();
  record.redo = [];
}

function saveEdit(note, record, action, options) {
  pushPageHistory(note, record, action);
  registerActivity(note, record, options);
}

function orderedStroke(record, stroke) {
  record.strokeOrder = (record.strokeOrder || 0) + 1;
  return { ...stroke, order: record.strokeOrder };
}

function applyStrokeHistory(note, record, insert, deleted) {
  const { strokes } = record;
  for (let index = deleted.length - 1; index >= 0; index--) {
    const entry = deleted[index];
    const position = entry.stroke.order === undefined
      ? entry.index : strokes.findIndex(stroke => stroke.order === entry.stroke.order);
    if (position >= 0) strokes.splice(position, 1);
  }
  for (const { index, stroke } of insert) {
    if (stroke.group && note.strokeGroups?.[stroke.group]?.undone) continue;
    if (stroke.group && record.undo.some(action =>
      action.removed?.some(entry => entry.stroke?.order === stroke.order))) continue;
    if (stroke.order === undefined) {
      strokes.splice(index, 0, stroke);
    } else {
      // Preserve the ink stacking order even when another page undoes a shared stroke.
      const position = strokes.findIndex(item => item.order > stroke.order);
      strokes.splice(position < 0 ? strokes.length : position, 0, stroke);
    }
  }
}

function editStrokes(record, stroke, removed, completed = false) {
  const deleted = [];
  if (removed.size) {
    record.strokes.forEach((entry, index) => {
      if (removed.has(entry)) deleted.push({ index, stroke: entry });
    });
  }
  if (!stroke && !deleted.length) return;
  if (stroke) stroke = orderedStroke(record, stroke);
  const added = stroke ? [{ index: record.strokes.length - deleted.length, stroke }] : [];
  if (stroke && !deleted.length) record.strokes.push(stroke);
  else applyStrokeHistory(activeNote, record, added, deleted);
  saveEdit(activeNote, record, { added, removed: deleted }, { stroke, addedContent: !!stroke && completed });
}

function editPenStroke(parts, color, width, completed) {
  if (parts.length === 1) {
    const { view, points } = parts[0];
    editStrokes(view.page, { color, width, points }, new Set(), completed);
    return;
  }
  const note = activeNote;
  const id = newId();
  const pages = new Map();
  for (const { view, points } of parts) {
    const record = view.page;
    const stroke = orderedStroke(record, { color, width, points, group: id });
    if (!pages.has(record)) pages.set(record, []);
    pages.get(record).push(stroke);
    record.strokes.push(stroke);
  }
  note.strokeGroups ??= {};
  note.strokeGroups[id] = { pageIds: [...pages.keys()].map(record => record.id) };
  const marker = { target: "stroke-group", id };
  for (const [record, strokes] of pages) {
    record.splitStrokes ??= {};
    record.splitStrokes[id] = strokes;
    pushPageHistory(note, record, marker);
  }
  registerPageChanges(note, [...pages].map(([record, strokes]) => ({ record, strokes })));
}

function editItems(note, record, items, removals = []) {
  const ids = new Set(removals.map(item => item.id));
  const removed = [];
  record.items.forEach((item, index) => {
    if (ids.has(item.id)) removed.push({ index, item });
  });
  if (!items.length && !removed.length) return;
  const first = removed[0]?.index ?? record.items.length;
  const added = items.map((item, index) => ({ index: first + index, item }));
  record.items = [...record.items];
  applyHistory(record.items, added, removed);
  const action = { target: "items", added, removed };
  saveEdit(note, record, action, { addedContent: items.length > 0 && !removals.length });
  return action;
}

function imageLayout(item) {
  const { x, y, width, height } = item;
  return { x, y, width, height };
}

function updateImageLayout(record, id, layout) {
  const geometry = imageLayout(layout);
  record.items = record.items.map(item =>
    item.id === id && item.type === "image" ? { ...item, ...geometry } : item);
}

function moveItem(record, before, after) {
  if (before.x === after.x && before.y === after.y && before.width === after.width
    && itemHeight(before) === itemHeight(after)) return;
  if (before.type === "text") {
    editItems(activeNote, record, [after], [before]);
    return;
  }
  const layout = imageLayout(after);
  updateImageLayout(record, before.id, layout);
  saveEdit(activeNote, record, { target: "image-layout", id: before.id, before: imageLayout(before), after: layout });
}

function historyIndex(note, record, undoing) {
  const history = undoing ? record.undo : record.redo;
  for (let index = history.length - 1; index >= 0; index--) {
    const action = history[index];
    if (action.target !== "stroke-group") return index;
    const group = note.strokeGroups?.[action.id];
    if (group && !group.discarded && Boolean(group.undone) !== undoing) return index;
  }
  return -1;
}

function stepStrokeGroup(note, action, undoing) {
  const group = note.strokeGroups[action.id];
  group.undone = undoing;
  const edits = [];
  for (const pageId of group.pageIds) {
    const record = notePages.find(entry => entry.id === pageId);
    if (!record) continue;
    const source = undoing ? record.undo : record.redo;
    const target = undoing ? record.redo : record.undo;
    const index = source.findIndex(entry => entry.target === action.target && entry.id === action.id);
    if (index >= 0) {
      source.splice(index, 1);
      target.push(action);
    }
    const entries = (record.splitStrokes?.[action.id] || []).map(stroke => ({ stroke }));
    if (undoing) applyStrokeHistory(note, record, [], entries);
    else applyStrokeHistory(note, record, entries, []);
    edits.push({ record });
  }
  registerPageChanges(note, edits);
}

function stepPageHistory(note, record, undoing) {
  const source = undoing ? record.undo : record.redo;
  const target = undoing ? record.redo : record.undo;
  const index = historyIndex(note, record, undoing);
  if (index < 0) return;
  const action = source[index];
  if (action.target === "stroke-group") {
    stepStrokeGroup(note, action, undoing);
    return;
  }
  source.splice(index, 1);
  if (action.target === "image-layout") {
    updateImageLayout(record, action.id, undoing ? action.before : action.after);
  } else {
    const insert = undoing ? action.removed : action.added;
    const deleted = undoing ? action.added : action.removed;
    if (action.target === "items") {
      record.items = [...record.items];
      applyHistory(record.items, insert, deleted);
    } else {
      applyStrokeHistory(note, record, insert, deleted);
    }
  }
  target.push(action);
  registerActivity(note, record);
}

function historyStep(undoing) {
  if (!paper.finishText()) return;
  paper.finish();
  if (page) stepPageHistory(activeNote, page, undoing);
}

function addBlankPage(note, template) {
  const record = newPage(template);
  note.pageIds.push(record.id);
  if (note === activeNote && notePages.length) {
    notePages.push(record);
    paper.appendPage(record);
  }
  return record;
}

function appendOverflowPage(template) {
  const record = addBlankPage(activeNote, template);
  registerPageChanges(activeNote, [], record);
}

function appendNotePage() {
  if (!page || !activeNote || !paper.finishText()) return;
  paper.finish();
  const template = activeNote.template ?? notePages.at(-1).template;
  const record = addBlankPage(activeNote, template);
  activeNote.modified = Date.now();
  library.save([put("pages", record), put("notes", activeNote)]);
  renderLibrary();
  changePage(notePages.length - 1);
  renderPageControls();
}

function pageDeleteButton(record) {
  const button = element("button", "icon-button delete-page");
  button.type = "button";
  button.append(icon("trash"));
  button.onclick = () => { void deleteNotePage(record).catch(report); };
  return button;
}

async function deleteNotePage(record) {
  const note = activeNote;
  const originalIndex = notePages.indexOf(record);
  if (originalIndex < 0 || notePages.length <= 1 || !paper.finishText()) return;
  paper.stopZoom();
  paper.finish();
  const confirmed = await ask({
    title: `Delete page ${originalIndex + 1}?`, action: "Delete page", danger: true,
    message: "This will remove the page and all its ink and attachments.",
  });
  if (!confirmed || activeNote !== note || notePages.length <= 1) return;
  const index = notePages.indexOf(record);
  if (index < 0) return;
  paper.finish();
  notePages.splice(index, 1);
  note.pageIds.splice(index, 1);
  for (const [id, group] of Object.entries(note.strokeGroups || {})) {
    group.pageIds = group.pageIds.filter(pageId => pageId !== record.id);
    if (!group.pageIds.length) delete note.strokeGroups[id];
  }
  note.modified = Date.now();
  if (page === record) page = notePages[Math.min(index, notePages.length - 1)];
  settings.pageIndex = notePages.indexOf(page);
  saveSelection([put("notes", note), remove("pages", record.id)]);
  paper.removePage(record, settings.pageIndex);
  renderPageControls();
  renderLibrary();
}

function attachmentTarget(record = page) {
  if (!record) return null;
  return { note: activeNote, pageId: record.id, y: paper.insertionY(record), color };
}

function visiblePage(note, pageId) {
  return activeNote === note && notePages.find(record => record.id === pageId);
}

async function readAttachmentPage(note, pageId) {
  const record = await library.read("pages", pageId);
  if (activeNote === note && openingPages) await openingPages;
  if (!record || !notes.includes(note) || !note.pageIds.includes(pageId)) return null;
  return visiblePage(note, pageId) || record;
}

async function insertItems(target, items) {
  if (!target || !items.length) return;
  const { note, pageId } = target;
  const record = visiblePage(note, pageId) || await readAttachmentPage(note, pageId);
  if (!record) return;
  record.items ??= [];
  editItems(note, record, items);
  if (activeNote === note && page === record && !paper.active && !paper.drag) {
    paper.select(record, items.at(-1));
  }
}

function positionAttachment(item, y, x = 32) {
  return {
    ...item,
    id: newId(),
    x: Math.min(x, PAPER_WIDTH - item.width),
    y: Math.max(0, Math.min(y, PAPER_HEIGHT - itemHeight(item))),
  };
}

async function insertImages(target, files) {
  if (!target) return;
  const images = [];
  let failed = 0;
  for (const file of files) {
    try {
      const { src, ratio } = await compressImage(file);
      const width = Math.min(580, 640 * ratio);
      const item = { type: "image", src, width, height: width / ratio };
      const offset = images.length % 7 * 24;
      images.push(positionAttachment(item, target.y + offset, 32 + offset));
    } catch (error) {
      console.error(error);
      failed++;
    }
  }
  await insertItems(target, images);
  if (failed) toast(failed === 1 ? "One image could not be opened." : `${failed} images could not be opened.`);
}

function makeTextBox(text, size, ink) {
  return fitTextBox({ type: "text", text, size, color: ink, width: 360 });
}

function openTextEditor(draft = "") {
  const target = attachmentTarget();
  if (!target || !paper.finishText()) return;
  paper.finish();
  textEditor = target;
  const input = $("text-value");
  input.setCustomValidity("");
  input.value = draft;
  $("text-size").value = "medium";
  $("text-dialog").showModal();
  input.focus();
}

function saveText(event) {
  event.preventDefault();
  const input = $("text-value");
  const text = input.value;
  const item = makeTextBox(text, $("text-size").value, textEditor.color);
  if (!text.trim() || !item) {
    input.setCustomValidity(item ? "Enter text for this box." : "This text does not fit on one page. Use a smaller font or shorten the text.");
    input.reportValidity();
    return;
  }
  $("text-dialog").close();
  void insertItems(textEditor, [positionAttachment(item, textEditor.y)]).catch(report);
}

function changeTextBox(record, before, after) {
  if (!notePages.includes(record) || !record.items.some(item => item.id === before.id)) return;
  editItems(activeNote, record, [after], [before]);
}

function showTextTools() {
  if (!page) return;
  openMenu($("text-tool"), [
    { label: "New text box…", action: () => openTextEditor() },
    { label: "Paste text or image", action: pasteFromClipboard },
  ]);
}

function copyItem() {
  if (!paper.finishText()) return;
  const item = paper.selectedItem;
  if (!item) return;
  internalClipboard = { ...item };
  clipboardPNG = null;
  if (item.type === "text") navigator.clipboard?.writeText?.(item.text).catch(() => {});
  else if (navigator.clipboard?.write && typeof ClipboardItem === "function") {
    clipboardPNG = clipboardImage(item);
    try {
      navigator.clipboard.write([new ClipboardItem({ "image/png": clipboardPNG })]).catch(() => {});
    } catch {
      // Safari can reject ClipboardItem creation. The internal copy is still available.
    }
    clipboardPNG.catch(() => {});
  }
  toast(item.type === "text" ? "Text box copied" : "Image copied");
}

function pasteItem(target, item) {
  return insertItems(target, [positionAttachment(item, target.y)]);
}

async function pasteText(target, text, copied) {
  if (!text.trim() || !target) return;
  if (copied?.type === "text" && copied.text === text) return pasteItem(target, copied);
  const item = makeTextBox(text, "medium", target.color);
  if (item) return pasteItem(target, item);
  if (activeNote === target.note && page?.id === target.pageId) {
    openTextEditor(text);
    toast("Choose a smaller font or shorten the text to fit one page.");
  }
}

async function sameImage(first, second) {
  if (!first || first.size !== second.size) return false;
  const a = new Uint8Array(await first.arrayBuffer());
  const b = new Uint8Array(await second.arrayBuffer());
  return a.every((byte, index) => byte === b[index]);
}

async function pasteFromClipboard(useInternal = false) {
  if (!paper.finishText()) return;
  paper.finish();
  const target = attachmentTarget(useInternal && paper.selectedPage ? paper.selectedPage : page);
  if (!target) return;
  const copied = internalClipboard;
  if (useInternal && copied) return pasteItem(target, copied);
  const png = clipboardPNG;
  const clipboard = navigator.clipboard;
  let data;
  try {
    if (clipboard?.read) {
      for (const item of await clipboard.read()) {
        const type = item.types.find(type => type.startsWith("image/"));
        if (type) {
          data = await item.getType(type);
          break;
        }
        if (!data && item.types.includes("text/plain")) data = await (await item.getType("text/plain")).text();
      }
    } else if (clipboard?.readText) {
      data = await clipboard.readText();
    }
  } catch {
    // The internal clipboard remains available when the browser denies access.
  }
  if (data instanceof Blob) {
    const encoded = await png?.catch(() => null);
    if (copied?.type === "image" && await sameImage(encoded, data)) return pasteItem(target, copied);
    return insertImages(target, [data]);
  }
  if (data?.trim()) return pasteText(target, data, copied);
  if (copied) return pasteItem(target, copied);
  toast("Use the system Paste command to insert text or an image.");
}

function handlePaste(event) {
  if (!page || document.querySelector("dialog[open]") || event.target.closest("input, textarea, select, [contenteditable]")) return;
  const data = event.clipboardData;
  if (!data) return;
  const images = [...data.files].filter(file => file.type.startsWith("image/"));
  if (!images.length) {
    for (const item of data.items || []) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) images.push(file);
      }
    }
  }
  const text = data.getData("text/plain");
  if (!images.length && !text.trim()) return;
  event.preventDefault();
  paper.finish();
  const target = attachmentTarget();
  if (images.length) void insertImages(target, images).catch(report);
  else void pasteText(target, text, internalClipboard).catch(report);
}

function duplicateItem() {
  if (!paper.finishText()) return;
  const item = paper.selectedItem;
  if (!item) return;
  const x = item.x + item.width + 20 <= PAPER_WIDTH ? item.x + 20 : Math.max(0, item.x - 20);
  const y = item.y + itemHeight(item) + 20 <= PAPER_HEIGHT ? item.y + 20 : Math.max(0, item.y - 20);
  const copy = positionAttachment(item, y, x);
  const record = paper.selectedPage;
  editItems(activeNote, record, [copy]);
  paper.select(record, copy);
}

async function restoreRemovedImage(note, pageId, entry) {
  const record = visiblePage(note, pageId) || await readAttachmentPage(note, pageId);
  if (!record || record.items.some(item => item.id === entry.item.id)) return;
  const last = record.undo.at(-1);
  if (last?.target === "items" && !last.added.length && last.removed.length === 1
    && last.removed[0].item.id === entry.item.id) {
    stepPageHistory(note, record, true);
  } else {
    // Preserve later edits by recording the restoration at the image's former layer.
    const index = Math.min(entry.index, record.items.length);
    const added = [{ index, item: entry.item }];
    record.items = [...record.items];
    applyHistory(record.items, added, []);
    saveEdit(note, record, { target: "items", added, removed: [] });
  }
}

function deleteItem() {
  if (!paper.finishText()) return;
  const item = paper.selectedItem;
  if (!item) return;
  const note = activeNote;
  const record = paper.selectedPage;
  focusPage(record);
  const action = editItems(note, record, [], [item]);
  if (item.type === "image" && action) {
    toast("Image removed", () => restoreRemovedImage(note, record.id, action.removed[0]));
  }
}

function closeMenu(returnFocus = false) {
  if (!menuAnchor) return;
  menuAnchor.setAttribute("aria-expanded", "false");
  if (returnFocus && menuAnchor.isConnected) menuAnchor.focus();
  $("menu").hidden = true;
  menuAnchor = null;
}

function openMenu(anchor, items, above = false) {
  const same = menuAnchor === anchor;
  closeMenu();
  if (same) return;
  const menu = $("menu");
  menu.replaceChildren(...items.map(item => {
    if (!item) {
      const divider = element("div", "menu-divider");
      divider.setAttribute("role", "separator");
      return divider;
    }
    const button = element("button", item.danger ? "menu-item danger" : "menu-item", item.label);
    button.type = "button";
    button.disabled = !!item.disabled;
    button.setAttribute("role", item.checked !== undefined ? "menuitemradio" : "menuitem");
    if (item.checked !== undefined) button.setAttribute("aria-checked", String(item.checked));
    if (item.checked) button.append(icon("check"));
    button.onclick = () => {
      closeMenu(true);
      try {
        Promise.resolve(item.action()).catch(report);
      } catch (error) {
        report(error);
      }
    };
    return button;
  }));
  menu.hidden = false;
  menuAnchor = anchor;
  anchor.setAttribute("aria-expanded", "true");
  const box = anchor.getBoundingClientRect();
  const left = Math.max(8, Math.min(box.left, window.innerWidth - menu.offsetWidth - 8));
  const below = box.bottom + 6;
  const top = above || below + menu.offsetHeight > window.innerHeight - 8
    ? box.top - menu.offsetHeight - 6 : below;
  menu.style.left = `${left}px`;
  menu.style.top = `${Math.max(8, top)}px`;
  menu.querySelector("button:not(:disabled)")?.focus();
}

function ask({ title, message, label, value = "", choices, choiceLabel = "Subject", selected, action = "Save", danger = false }) {
  const dialog = $("dialog");
  if (dialog.open) return Promise.resolve(null);
  const input = $("dialog-input");
  const select = $("dialog-select");
  input.setCustomValidity("");
  $("dialog-title").textContent = title;
  $("dialog-message").textContent = message || "";
  $("dialog-message").hidden = !message;
  $("dialog-field").hidden = !label;
  $("dialog-label").textContent = label || "";
  input.value = value;
  input.required = !!label;
  $("dialog-choice").hidden = !choices;
  $("dialog-choice-label").textContent = choiceLabel;
  select.replaceChildren(...(choices || []).map(choice => new Option(choice.name, choice.id || "")));
  if (choices) select.value = selected || "";
  select.disabled = !choices;
  $("dialog-confirm").textContent = action;
  $("dialog-confirm").classList.toggle("danger", danger);
  dialog.showModal();
  const result = new Promise(resolve => { resolveDialog = resolve; });
  if (label) {
    input.focus();
    input.select();
  } else {
    $(danger ? "dialog-cancel" : choices ? "dialog-select" : "dialog-confirm").focus();
  }
  return result;
}

function finishDialog(confirmed) {
  const resolve = resolveDialog;
  if (!resolve) return;
  resolveDialog = null;
  const result = confirmed
    ? { text: $("dialog-input").value.trim(), choice: $("dialog-select").value || null }
    : null;
  $("dialog").close();
  resolve(result);
}

function subjectChoices() {
  return [{ id: null, name: "Unfiled" }, ...folders];
}

async function createFolder() {
  const result = await ask({ title: "New subject", label: "Subject name", action: "Create subject" });
  if (!result) return;
  const folder = { id: newId(), name: result.text };
  folders.push(folder);
  library.save([put("folders", folder)]);
  $("search").value = "";
  selectFolder(folder.id);
}

async function renameFolder(folder) {
  const result = await ask({ title: "Rename subject", label: "Subject name", value: folder.name });
  if (!result || result.text === folder.name) return;
  folder.name = result.text;
  library.save([put("folders", folder)]);
  renderLibrary();
  renderHeader();
}

async function deleteFolder(folder) {
  const hasNotes = notes.some(note => note.folderId === folder.id);
  const result = await ask({
    title: `Delete ${folder.name}?`, action: "Delete subject", danger: true,
    message: hasNotes ? "Notes in this subject will move to Unfiled." : "This subject folder will be removed.",
  });
  if (!result) return;
  const changes = [remove("folders", folder.id)];
  for (const note of notes) {
    if (note.folderId !== folder.id) continue;
    note.folderId = null;
    changes.push(put("notes", note));
  }
  folders = folders.filter(item => item.id !== folder.id);
  if (settings.folderId === folder.id) settings.folderId = null;
  saveSelection(changes);
  renderLibrary();
  renderHeader();
}

function folderMenu(anchor, folder) {
  openMenu(anchor, [
    { label: "Install Folder", action: () => runExport(() => installArchive(folder.id)), disabled: preparingExport },
    null,
    { label: "Rename subject", action: () => renameFolder(folder) },
    { label: "Delete subject", danger: true, action: () => deleteFolder(folder) },
  ]);
}

async function createNote() {
  if (!library) return;
  const result = await ask({
    title: "New note", label: "Note title", choices: subjectChoices(),
    selected: settings.folderId || activeNote?.folderId, action: "Create note",
  });
  if (!result) return;
  const record = newPage(settings.template);
  const note = {
    id: newId(), title: result.text, folderId: result.choice, template: record.template,
    pageIds: [record.id], modified: Date.now(),
  };
  notes.push(note);
  library.save([put("notes", note), put("pages", record)]);
  $("search").value = "";
  if (settings.folderId) settings.folderId = note.folderId;
  if (SMALL_SCREEN.matches) setSidebar(true);
  void openNote(note, 0, [record]);
}

async function renameNote(note) {
  const result = await ask({ title: "Rename note", label: "Note title", value: note.title });
  if (!result || result.text === note.title) return;
  note.title = result.text;
  note.modified = Date.now();
  library.save([put("notes", note)]);
  renderLibrary();
  renderHeader();
}

async function readNotePages(note) {
  if (note === activeNote && notePages.length) return [...notePages];
  return Promise.all(note.pageIds.map(async id => {
    const record = await library.read("pages", id);
    if (!record) throw new Error("A page is missing from this note.");
    return record;
  }));
}

async function duplicateNote(note) {
  paper.finish();
  const source = await readNotePages(note);
  const copies = source.map(record => ({
    ...record, id: newId(), strokes: record.strokes.map(({ group, ...stroke }) => stroke),
    items: [...(record.items || [])], splitStrokes: undefined, undo: [], redo: [],
  }));
  const copy = {
    ...note, id: newId(), title: `${note.title.slice(0, 113)} (copy)`, strokeGroups: undefined,
    modified: Date.now(), pageIds: copies.map(record => record.id),
  };
  notes.push(copy);
  library.save([put("notes", copy), ...copies.map(record => put("pages", record))]);
  $("search").value = "";
  if (settings.folderId) settings.folderId = copy.folderId;
  void openNote(copy, 0, copies);
  toast("Note duplicated");
}

async function moveNote(note) {
  const result = await ask({ title: "Move note", choices: subjectChoices(), selected: note.folderId, action: "Move note" });
  if (!result || result.choice === note.folderId) return;
  note.folderId = result.choice;
  note.modified = Date.now();
  if (activeNote === note && settings.folderId) settings.folderId = result.choice;
  saveSelection([put("notes", note)]);
  renderLibrary();
  renderHeader();
}

async function deleteNote(note) {
  const result = await ask({
    title: `Delete ${note.title}?`, action: "Delete note", danger: true,
    message: "All pages in this note will be deleted from this device.",
  });
  if (!result) return;
  paper.finish();
  notes = notes.filter(item => item.id !== note.id);
  library.save([remove("notes", note.id), ...note.pageIds.map(id => remove("pages", id))]);
  if (activeNote === note) void openNote(matchingNotes()[0] || null);
  else renderLibrary();
}

function noteMenu(anchor, note) {
  const paperMode = anchor === $("note-menu")
    ? [{ label: "Full-Screen Paper Mode", disabled: !page, action: () => setPaperMode(true) }, null]
    : [];
  openMenu(anchor, [
    ...paperMode,
    { label: "Rename note", action: () => renameNote(note) },
    { label: "Duplicate note", action: () => duplicateNote(note) },
    { label: "Move to subject", action: () => moveNote(note) },
    null,
    { label: "Delete note", danger: true, action: () => deleteNote(note) },
  ]);
}

function templateMenu() {
  if (!page) return;
  openMenu($("templates"), [
    ...Object.entries(TEMPLATES).map(([id, label]) => ({
      label, checked: id === page.template, action: () => {
        paper.finish();
        if (!page || page.template === id) return;
        page.template = activeNote.template = id;
        registerActivity(activeNote, page);
      },
    })),
    null,
    { label: "Set default template…", action: async () => {
      const note = activeNote;
      const result = await ask({
        title: "Default paper template", message: "Applies to new pages and notes.",
        choices: Object.entries(TEMPLATES).map(([id, name]) => ({ id, name })),
        selected: note.template ?? notePages.at(-1).template, choiceLabel: "Paper template",
      });
      if (!result) return;
      settings.template = note.template = result.choice;
      saveSelection([put("notes", note)]);
    } },
  ], true);
}

async function clearPage() {
  const current = page;
  const result = await ask({ title: "Clear ink on this page?", message: "You can restore the strokes with Undo.", action: "Clear ink", danger: true });
  if (result && page === current) editStrokes(page, null, new Set(page.strokes));
}

function safeFilename(name) {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").replace(/[. ]+$/, "") || "Clean Notes";
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = element("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function exportName(label, used) {
  const name = safeFilename(label.normalize("NFC")).replace(/^\.+/, "").trim() || "Clean Notes";
  const { read } = new TextEncoder().encodeInto(name, new Uint8Array(240));
  const stem = name.slice(0, read).replace(/[. ]+$/, "");
  let candidate = stem;
  for (let suffix = 2; used.has(candidate.toLowerCase()); suffix++) candidate = `${stem} (${suffix})`;
  used.add(candidate.toLowerCase());
  return candidate;
}

function exportGroups(subjects, records) {
  const unfiled = { subject: null, name: "Unfiled", notes: [] };
  const byId = new Map([...subjects].sort((a, b) => a.id.localeCompare(b.id))
    .map(subject => [subject.id, { subject, notes: [] }]));
  for (const note of [...records].sort((a, b) => a.id.localeCompare(b.id))) {
    const group = byId.get(note.folderId) ?? unfiled;
    group.notes.push({ note });
  }
  const groups = [...byId.values()];
  const used = new Set();
  if (unfiled.notes.length) {
    used.add("unfiled");
    groups.push(unfiled);
  }
  for (const group of groups) {
    if (group.subject) group.name = exportName(group.subject.name, used);
    const noteNames = new Set();
    for (const entry of group.notes) entry.name = exportName(entry.note.title, noteNames);
  }
  return groups;
}

async function noteExportFiles({ note, name }, pages, subject) {
  if (pages.some(record => !record)) throw new Error(`A page is missing from "${note.title}".`);
  const backup = backupDocument(subject ? [subject] : [], [{ ...note, folderId: subject?.id ?? null }], pages);
  const editable = new File([JSON.stringify(backup)], `${name}.cleannotes`, { type: "application/json" });
  const pdf = new File([await createNotePDF(pages)], `${name}.pdf`, { type: "application/pdf" });
  return [pdf, editable];
}

async function installArchive(subjectId) {
  let groups;
  let pages;
  if (subjectId) {
    groups = structuredClone(exportGroups(folders, notes).filter(group => group.subject?.id === subjectId));
    if (!groups.length) throw new Error("This subject is no longer available.");
    const pageIds = new Set(groups[0].notes.flatMap(({ note }) => note.pageIds));
    ({ pages } = await library.snapshot(["pages"], { pages: pageIds }));
  } else {
    const backup = await makeBackup(library);
    groups = exportGroups(backup.folders, backup.notes);
    pages = backup.pages;
  }

  const pageById = new Map(pages.map(record => [record.id, record]));
  const entries = [];
  for (const group of groups) {
    const path = `${group.name}/`;
    entries.push({ name: path });
    for (const entry of group.notes) {
      const records = entry.note.pageIds.map(id => pageById.get(id));
      for (const file of await noteExportFiles(entry, records, group.subject)) {
        entries.push({ name: path + file.name, data: file });
      }
    }
  }
  const title = subjectId ? groups[0].subject.name : LIBRARY_EXPORT_TITLE;
  const name = subjectId ? groups[0].name : title;
  const zip = await zipFiles(entries);
  return { files: [new File([zip], `${name}.zip`, { type: zip.type })], title };
}

async function saveNoteFiles() {
  for (const group of exportGroups(folders, notes)) {
    const entry = group.notes.find(({ note }) => note === activeNote);
    if (!entry) continue;
    const title = entry.note.title;
    const files = await noteExportFiles(entry, structuredClone(notePages), group.subject);
    return { files, title };
  }
  throw new Error("This note is no longer available.");
}

async function downloadExport({ files }) {
  if (files.length === 1) {
    download(files[0], files[0].name);
    return;
  }
  const zip = await zipFiles(files.map(file => ({ name: file.name, data: file })));
  download(zip, files[0].name.replace(/\.pdf$/, ".zip"));
}

function offerShare(prepared) {
  preparedExport = prepared;
  $("share-dialog").showModal();
}

async function sharePrepared(prepared, retry = false) {
  try {
    await navigator.share(prepared);
    $("share-dialog").close();
  } catch (error) {
    if (error.name === "AbortError") return;
    if (!retry && error.name === "NotAllowedError") {
      offerShare(prepared);
    } else {
      $("share-dialog").close();
      await downloadExport(prepared);
    }
  }
}

function renderExportControls() {
  $("install-all").disabled = !library || preparingExport;
  $("save-file").disabled = !page || preparingExport;
}

async function runExport(build, button) {
  if (!library || preparingExport || !paper.finishText()) return;
  paper.finish();
  preparingExport = true;
  renderExportControls();
  const label = button?.querySelector("span");
  const originalLabel = label?.textContent;
  if (label) label.textContent = "Preparing…";
  else toast("Preparing export…");
  try {
    const prepared = await build();
    if (!navigator.share || !navigator.canShare?.({ files: prepared.files })) {
      await downloadExport(prepared);
    } else if (navigator.userActivation?.isActive === false) {
      offerShare(prepared);
    } else {
      await sharePrepared(prepared);
    }
  } finally {
    preparingExport = false;
    renderExportControls();
    if (label) label.textContent = originalLabel;
  }
}

async function shareNotePDF() {
  const title = activeNote.title;
  const pdf = await createNotePDF(structuredClone(notePages));
  return { files: [new File([pdf], `${safeFilename(title)}.pdf`, { type: pdf.type })], title };
}

async function printNote() {
  const note = activeNote;
  if (!note || !page) return;
  paper.finish();
  const records = await readNotePages(note);
  const output = $("print-document");
  for (const url of printURLs) URL.revokeObjectURL(url);
  printURLs = [];
  output.replaceChildren();
  for (const [index, record] of records.entries()) {
    const image = element("img");
    const url = URL.createObjectURL(await renderPageImage(record, "print"));
    printURLs.push(url);
    image.alt = `Page ${index + 1}`;
    image.src = url;
    await image.decode();
    const sheet = element("section", "print-page");
    sheet.append(image);
    output.append(sheet);
  }
  window.print();
}

async function exportPNG(allPages = false) {
  const note = activeNote;
  const record = page;
  if (!note || !record) return;
  paper.finish();
  const theme = settings.dark ? "dark" : "light";
  const filename = safeFilename(note.title);
  if (allPages && note.pageIds.length > 1) {
    const files = [];
    const records = await readNotePages(note);
    for (const [index, item] of records.entries()) {
      files.push({
        name: `page-${String(index + 1).padStart(3, "0")}.png`,
        data: await renderPageImage(item, theme),
      });
    }
    download(await zipFiles(files), `${filename} - PNG pages.zip`);
  } else {
    const suffix = note.pageIds.length > 1 ? ` - Page ${settings.pageIndex + 1}` : "";
    download(await renderPageImage(record, theme), `${filename}${suffix}.png`);
  }
}

async function exportBackup() {
  paper.finish();
  const backup = await makeBackup(library);
  const stamp = new Date().toISOString().slice(0, 10);
  download(new Blob([JSON.stringify(backup)], { type: "application/json" }), `clean-notes-${stamp}.json`);
}

async function importBackup(file) {
  const backup = parseBackup(await file.text());
  const count = backup.notes.length;
  const result = await ask({
    title: "Import backup?",
    message: `Add ${count} ${count === 1 ? "note" : "notes"} and ${backup.folders.length} ${backup.folders.length === 1 ? "subject" : "subjects"} to this library. Existing notes are kept.`,
    action: "Import backup",
  });
  if (!result) return;
  const folderIds = new Map(backup.folders.map(folder => [folder.id, newId()]));
  const pageIds = new Map(backup.pages.map(record => [record.id, newId()]));
  const importedFolders = backup.folders.map(folder => ({ ...folder, id: folderIds.get(folder.id) }));
  const importedPages = backup.pages.map(record => ({ ...record, id: pageIds.get(record.id) }));
  const importedNotes = backup.notes.map(note => ({
    ...note, id: newId(), folderId: folderIds.get(note.folderId) || null,
    pageIds: note.pageIds.map(id => pageIds.get(id)),
    strokeGroups: note.strokeGroups && Object.fromEntries(Object.entries(note.strokeGroups)
      .map(([id, group]) => [id, { ...group, pageIds: group.pageIds.map(pageId => pageIds.get(pageId)) }])),
  }));
  const changes = [
    ...importedFolders.map(folder => put("folders", folder)),
    ...importedPages.map(record => put("pages", record)),
    ...importedNotes.map(note => put("notes", note)),
  ];
  if (changes.length) library.save(changes);
  folders.push(...importedFolders);
  notes.push(...importedNotes);
  $("search").value = "";
  settings.folderId = null;
  if (!activeNote && importedNotes.length) void openNote(importedNotes[0]);
  else {
    renderLibrary();
    saveSelection();
  }
  toast(`Imported ${count} ${count === 1 ? "note" : "notes"}`);
}

function backupMenu(anchor) {
  if (!library) return;
  openMenu(anchor, [
    { label: "Share note as PDF", action: () => runExport(shareNotePDF), disabled: !page || preparingExport },
    { label: "Print or save note as PDF", action: printNote, disabled: !page },
    { label: "Export page as PNG", action: () => exportPNG(), disabled: !page },
    ...(activeNote?.pageIds.length > 1 ? [{ label: "Export all pages as PNG (ZIP)", action: () => exportPNG(true), disabled: !page }] : []),
    null,
    { label: "Export all notes (.json)", action: exportBackup },
    { label: "Import notes (.json or .cleannotes)", action: () => $("import-file").click() },
  ]);
}

function handleKeys(event) {
  if (menuAnchor) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const buttons = [...$("menu").querySelectorAll("button:not(:disabled)")];
      if (!buttons.length) return;
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const index = buttons.indexOf(document.activeElement);
      buttons[(index + direction + buttons.length) % buttons.length].focus();
    }
    return;
  }
  if (document.querySelector("dialog[open]") || event.target.closest("input, select, textarea, [contenteditable]")) return;
  if (!page) return;
  const key = event.key.toLowerCase();
  if ((event.metaKey || event.ctrlKey) && (key === "z" || key === "y")) {
    event.preventDefault();
    historyStep(key === "z" && !event.shiftKey);
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if ((key === "backspace" || key === "delete") && paper.selectedItem?.type === "image") {
    event.preventDefault();
    deleteItem();
    return;
  }
  const shortcut = { p: "pen", e: "eraser", l: "lasso", s: "select" }[key];
  if (shortcut) chooseTool(shortcut);
  if (key === "escape") {
    if (paper.fullScreen) {
      event.preventDefault();
      setPaperMode(false);
      return;
    }
    paper.cancel();
    paper.deselect();
  }
  if (event.code === "Space" && !event.target.closest("button")) {
    event.preventDefault();
    paper.space = true;
  }
}

function connectControls() {
  $("sidebar-toggle").onclick = () => {
    const closed = !sidebarClosed;
    paper.finish();
    closeMenu();
    setSidebar(closed);
  };
  $("sidebar-backdrop").onclick = () => setSidebar(true);
  $("paper-mode").onclick = () => setPaperMode(!paper.fullScreen);
  $("paper-slide").onclick = () => slidePaperToolbar($("paper-slide").getAttribute("aria-expanded") === "true");
  $("paper-rail-exit").onclick = $("paper-corner-exit").onclick = () => setPaperMode(false);
  $("all-notes").onclick = () => selectFolder(null);
  $("new-folder").onclick = () => { if (library) void createFolder().catch(report); };
  $("new-note").onclick = $("empty-new").onclick = () => { void createNote().catch(report); };
  $("search").oninput = renderLibrary;
  $("note-menu").onclick = () => { if (activeNote) noteMenu($("note-menu"), activeNote); };
  $("backup").onclick = () => backupMenu($("backup"));
  $("export").onclick = () => backupMenu($("export"));
  $("install-all").onclick = () => { void runExport(installArchive, $("install-all")).catch(report); };
  $("save-file").onclick = () => { if (page) void runExport(saveNoteFiles, $("save-file")).catch(report); };
  $("share-cancel").onclick = () => $("share-dialog").close();
  $("share-download").onclick = () => {
    void downloadExport(preparedExport).catch(report);
    $("share-dialog").close();
  };
  $("share-ready").onclick = async () => {
    const button = $("share-ready");
    button.disabled = true;
    try {
      await sharePrepared(preparedExport, true);
    } catch (error) {
      report(error);
    } finally {
      button.disabled = false;
    }
  };
  $("share-dialog").onclose = () => { preparedExport = null; };
  $("previous-page").onclick = () => changePage(settings.pageIndex - 1);
  $("next-page").onclick = () => changePage(settings.pageIndex + 1);
  $("page-select").onchange = event => changePage(Number(event.target.value));
  $("new-page").onclick = $("add-page").onclick = appendNotePage;
  $("delete-current-page").onclick = () => { if (page) void deleteNotePage(page).catch(report); };
  $("templates").onclick = templateMenu;
  $("undo").onclick = () => historyStep(true);
  $("redo").onclick = () => historyStep(false);
  $("clear").onclick = () => { void clearPage().catch(report); };
  $("zoom").onclick = () => paper.reset();
  $("zoom-out").onclick = () => paper.stepZoom(-1);
  $("zoom-in").onclick = () => paper.stepZoom(1);
  $("pencil-only").onclick = () => {
    if (!library) return;
    paper.finish();
    settings.pencil = !settings.pencil;
    renderTools();
    saveSelection();
  };
  $("dark-paper").onclick = () => {
    paper.finish();
    settings.dark = !settings.dark;
    renderTools();
    saveSelection();
  };
  for (const button of toolButtons) button.onclick = () => {
    paper.finish();
    chooseTool(button.dataset.tool);
  };
  for (const button of swatches) button.onclick = () => {
    paper.finish();
    color = button.dataset.color;
    tool = "pen";
    renderTools();
  };
  for (const button of nibs) button.onclick = () => {
    paper.finish();
    width = Number(button.dataset.width);
    tool = "pen";
    renderTools();
  };
  $("custom-color").oninput = event => {
    paper.finish();
    color = event.target.value;
    tool = "pen";
    renderTools();
  };
  $("insert-image").onclick = () => {
    paper.finish();
    imageTarget = attachmentTarget();
    $("image-file").click();
  };
  $("image-file").onchange = event => {
    const files = [...event.target.files];
    event.target.value = "";
    if (files.length) void insertImages(imageTarget, files).catch(report);
  };
  $("text-tool").onclick = showTextTools;
  $("text-form").onsubmit = saveText;
  $("text-value").oninput = () => $("text-value").setCustomValidity("");
  $("text-size").onchange = () => $("text-value").setCustomValidity("");
  $("text-cancel").onclick = () => $("text-dialog").close();
  $("edit-text").onclick = () => {
    if (paper.editing) paper.finishText();
    else paper.startText();
  };
  for (const button of $("item-font-sizes").children) {
    button.onpointerdown = event => { if (paper.editing) event.preventDefault(); };
    button.onclick = () => paper.changeTextSize(button.dataset.textSize);
  }
  $("copy-item").onclick = copyItem;
  $("paste-item").onclick = () => { void pasteFromClipboard(true).catch(report); };
  $("duplicate-item").onclick = duplicateItem;
  $("delete-item").onclick = deleteItem;
  document.addEventListener("paste", handlePaste);
  document.addEventListener("copy", event => {
    const item = paper.selectedItem;
    if (!item || document.querySelector("dialog[open]")
      || event.target.closest("input, select, textarea, [contenteditable]")) return;
    event.preventDefault();
    if (item.type === "text") event.clipboardData?.setData("text/plain", item.text);
    copyItem();
  });
  $("import-file").onchange = event => {
    const [file] = event.target.files;
    event.target.value = "";
    if (file) void importBackup(file).catch(report);
  };
  $("dialog-cancel").onclick = () => finishDialog(false);
  $("dialog").oncancel = event => {
    event.preventDefault();
    finishDialog(false);
  };
  $("dialog-form").onsubmit = event => {
    event.preventDefault();
    const input = $("dialog-input");
    if (input.required && !input.value.trim()) {
      input.setCustomValidity("Enter a name.");
      input.reportValidity();
      return;
    }
    finishDialog(true);
  };
  $("dialog-input").oninput = event => event.target.setCustomValidity("");
  for (const type of ["selectstart", "contextmenu"]) {
    document.addEventListener(type, preventPaperSelection, { capture: true });
  }
  document.addEventListener("keydown", handleKeys);
  document.addEventListener("keyup", event => { if (event.code === "Space") paper.space = false; });
  document.addEventListener("pointerdown", event => {
    if (menuAnchor && !$("menu").contains(event.target) && !menuAnchor.contains(event.target)) closeMenu();
  });
  document.addEventListener("focusin", event => {
    if (menuAnchor && !$("menu").contains(event.target) && !menuAnchor.contains(event.target)) closeMenu();
  });
  window.addEventListener("resize", () => closeMenu());
  window.addEventListener("blur", () => { paper.space = false; });
  window.addEventListener("online", () => { void library?.flush(); });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    paper.finishText();
    paper.finish();
    void library?.flushNow();
  });
  $("sidebar").addEventListener("scroll", () => closeMenu(), true);
  const closeSidebarInDrawer = event => { if (event.matches) setSidebar(true); };
  SMALL_SCREEN.addEventListener("change", closeSidebarInDrawer);
  matchMedia(PORTRAIT_DRAWER).addEventListener("change", closeSidebarInDrawer);
}

async function start() {
  connectControls();
  setSidebar(sidebarClosed);
  if (navigator.storage?.persist) {
    navigator.storage.persist().catch(() => {});
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./service-worker.js", { scope: "./" }).catch(error => {
      console.error("Offline app installation failed", error);
      toast("Offline loading is unavailable until the app can cache its files.");
    });
  }

  try {
    library = await Library.open(setSaveStatus, () => {
      const starter = starterLibrary();
      return { ...starter, meta: [{ ...DEFAULT_SETTINGS, noteId: starter.notes[0].id }] };
    });
    const stored = await library.snapshot(["folders", "notes", "meta"]);
    const workspace = stored.meta.find(record => record.id === DEFAULT_SETTINGS.id);
    folders = stored.folders;
    notes = stored.notes;
    settings = { ...settings, ...workspace };
    setSaveStatus("saved");
    if (settings.folderId && !folders.some(folder => folder.id === settings.folderId)) settings.folderId = null;
    renderTools();
    await openNote(notes.find(note => note.id === settings.noteId) || null, settings.pageIndex);
  } catch (error) {
    library = null;
    setSaveStatus("error", error);
    showEmpty("Local storage is unavailable", "Open Clean Notes in a browser with IndexedDB enabled.");
  }
}

void start();
