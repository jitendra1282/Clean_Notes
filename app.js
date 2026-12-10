import {
  DEFAULT_SETTINGS, Library, TEMPLATES, makeBackup, newId, newPage, parseBackup, put, remove,
} from "./db.js";
import { PaperCanvas, renderPageImage } from "./canvas.js";
import { starterLibrary } from "./starter.js";

const $ = id => document.getElementById(id);
const SMALL_SCREEN = matchMedia("(max-width: 760px)");
const SVG_NS = "http://www.w3.org/2000/svg";
const HISTORY_LIMIT = 100;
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
let pageRequest = 0;
let tool = "pen";
let color = "ink";
let width = 1;
let menuAnchor = null;
let toastTimer;
let printURLs = [];
let sidebarClosed = SMALL_SCREEN.matches;

const paper = new PaperCanvas($("viewport"), {
  edit: editStrokes,
  zoom: factor => { $("zoom").querySelector("span").textContent = `${Math.round(factor * 100)}%`; },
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

function setSaveStatus(state, error) {
  $("save-status").dataset.state = state;
  $("save-label").textContent = {
    saved: "Saved locally", saving: "Saving…", error: "Save failed",
  }[state];
  $("save-status").title = error ? "Export a backup to keep unsaved edits. Saving retries on the next edit." : "";
  if (error) console.error("IndexedDB save failed", error);
}

function toast(message) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").hidden = false;
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 3800);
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
  $("template-label").textContent = TEMPLATES[page.template];
  $("templates").setAttribute("aria-label", `Paper template: ${TEMPLATES[page.template]}`);
  $("templates").title = TEMPLATES[page.template];
  $("undo").disabled = !page.undo.length;
  $("redo").disabled = !page.redo.length;
  $("clear").disabled = !page.strokes.length;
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
  $("editor").hidden = true;
  $("empty-workspace").hidden = false;
  $("empty-title").textContent = title;
  $("empty-message").textContent = message;
  $("empty-new").hidden = !library;
}

async function openNote(note, index = 0, loadedPage = null) {
  paper.finish();
  const request = ++pageRequest;
  activeNote = note;
  page = null;
  settings.noteId = note?.id || null;
  settings.pageIndex = note ? Math.max(0, Math.min(index, note.pageIds.length - 1)) : 0;
  renderHeader();
  renderLibrary();

  if (!note) {
    paper.showPage(null, false);
    showEmpty();
    saveSelection();
    return;
  }
  if (!loadedPage) showEmpty("Opening page…", "");
  try {
    const record = loadedPage || await library.read("pages", note.pageIds[settings.pageIndex]);
    if (request !== pageRequest) return;
    if (!record) throw new Error("The selected page could not be found.");
    page = record;
    $("empty-workspace").hidden = true;
    $("editor").hidden = false;
    paper.showPage(page);
    renderPageControls();
    saveSelection();
  } catch (error) {
    if (request !== pageRequest) return;
    paper.showPage(null, false);
    showEmpty("Could not open this page", error.message);
    report(error);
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

function changePage(index) {
  if (!page || !activeNote || index === settings.pageIndex || index < 0 || index >= activeNote.pageIds.length) return;
  void openNote(activeNote, index);
}

function registerActivity(appendedStroke) {
  const top = matchingNotes()[0];
  activeNote.modified = Date.now();
  library.save([put("pages", page), put("notes", activeNote)]);
  paper.updatePage(page, appendedStroke);
  renderPageControls();
  if (top?.id !== activeNote.id) renderLibrary();
}

function applyHistory(strokes, insert, deleted) {
  for (let index = deleted.length - 1; index >= 0; index--) strokes.splice(deleted[index].index, 1);
  for (const entry of insert) strokes.splice(entry.index, 0, entry.stroke);
}

function editStrokes(stroke, removed, hideSidebar = true) {
  if (!page) return;
  const deleted = [];
  if (removed.size) {
    page.strokes.forEach((entry, index) => {
      if (removed.has(entry)) deleted.push({ index, stroke: entry });
    });
  }
  if (!stroke && !deleted.length) return;
  const added = stroke ? [{ index: page.strokes.length - deleted.length, stroke }] : [];
  applyHistory(page.strokes, added, deleted);
  page.undo.push({ added, removed: deleted });
  if (page.undo.length > HISTORY_LIMIT) page.undo.shift();
  page.redo = [];
  registerActivity(stroke);
  if (hideSidebar && !sidebarClosed) setSidebar(true);
}

function historyStep(undoing) {
  paper.finish();
  if (!page) return;
  const source = undoing ? page.undo : page.redo;
  const target = undoing ? page.redo : page.undo;
  const action = source.pop();
  if (!action) return;
  if (undoing) applyHistory(page.strokes, action.removed, action.added);
  else applyHistory(page.strokes, action.added, action.removed);
  target.push(action);
  registerActivity();
}

function newNotePage() {
  if (!page || !activeNote) return;
  paper.finish();
  const record = newPage(settings.template);
  activeNote.pageIds.push(record.id);
  activeNote.modified = Date.now();
  library.save([put("pages", record), put("notes", activeNote)]);
  void openNote(activeNote, activeNote.pageIds.length - 1, record);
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
      Promise.resolve().then(item.action).catch(report);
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
  dialog.returnValue = "";
  dialog.showModal();
  if (label) {
    input.focus();
    input.select();
  } else {
    $(danger ? "dialog-cancel" : choices ? "dialog-select" : "dialog-confirm").focus();
  }
  return new Promise(resolve => {
    dialog.addEventListener("close", () => {
      resolve(dialog.returnValue === "confirm" ? { text: input.value.trim(), choice: select.value || null } : null);
    }, { once: true });
  });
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
  const note = { id: newId(), title: result.text, folderId: result.choice, pageIds: [record.id], modified: Date.now() };
  notes.push(note);
  library.save([put("notes", note), put("pages", record)]);
  $("search").value = "";
  if (settings.folderId) settings.folderId = note.folderId;
  if (SMALL_SCREEN.matches) setSidebar(true);
  void openNote(note, 0, record);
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
  const result = [];
  for (const id of note.pageIds) {
    const record = await library.read("pages", id);
    if (!record) throw new Error("A page is missing from this note.");
    result.push(record);
  }
  return result;
}

async function duplicateNote(note) {
  paper.finish();
  const source = await readNotePages(note);
  const copies = source.map(record => ({ ...record, id: newId(), strokes: [...record.strokes], undo: [], redo: [] }));
  const copy = {
    ...note, id: newId(), title: `${note.title.slice(0, 113)} (copy)`,
    modified: Date.now(), pageIds: copies.map(record => record.id),
  };
  notes.push(copy);
  library.save([put("notes", copy), ...copies.map(record => put("pages", record))]);
  $("search").value = "";
  if (settings.folderId) settings.folderId = copy.folderId;
  void openNote(copy, 0, copies[0]);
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
  openMenu(anchor, [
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
        page.template = id;
        registerActivity();
      },
    })),
    null,
    { label: "Set default template…", action: async () => {
      const result = await ask({
        title: "Default paper template", message: "Applies to new pages and notes.",
        choices: Object.entries(TEMPLATES).map(([id, name]) => ({ id, name })),
        selected: settings.template, choiceLabel: "Paper template",
      });
      if (!result) return;
      settings.template = result.choice;
      saveSelection();
    } },
  ], true);
}

async function clearPage() {
  const current = page;
  const result = await ask({ title: "Clear this page?", message: "You can restore the strokes with Undo.", action: "Clear page", danger: true });
  if (result && page === current) editStrokes(null, new Set(page.strokes), false);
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
        data: new Uint8Array(await (await renderPageImage(item, theme)).arrayBuffer()),
      });
    }
    download(zipFiles(files), `${filename} - PNG pages.zip`);
  } else {
    const suffix = note.pageIds.length > 1 ? ` - Page ${settings.pageIndex + 1}` : "";
    download(await renderPageImage(record, theme), `${filename}${suffix}.png`);
  }
}

function zipFiles(files) {
  // PNG data is already compressed. ZIP stores each image with its own CRC and filename.
  const table = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    return value;
  });
  const entries = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;
  for (const file of files) {
    let crc = 0xffffffff;
    for (const byte of file.data) crc = (crc >>> 8) ^ table[(crc ^ byte) & 255];
    crc ^= 0xffffffff;
    const name = new TextEncoder().encode(file.name);
    const local = new DataView(new ArrayBuffer(30));
    const central = new DataView(new ArrayBuffer(46));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(12, 0x21, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, file.data.length, true);
    local.setUint32(22, file.data.length, true);
    local.setUint16(26, name.length, true);
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4, 26), 6);
    central.setUint32(42, offset, true);
    entries.push(local.buffer, name, file.data);
    directory.push(central.buffer, name);
    offset += local.byteLength + name.length + file.data.length;
    directorySize += central.byteLength + name.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...entries, ...directory, end.buffer], { type: "application/zip" });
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

function backupMenu() {
  if (!library) return;
  openMenu($("backup"), [
    { label: "Print or save note as PDF", action: printNote, disabled: !page },
    { label: "Export page as PNG", action: () => exportPNG(), disabled: !page },
    ...(activeNote?.pageIds.length > 1 ? [{ label: "Export all pages as PNG (ZIP)", action: () => exportPNG(true), disabled: !page }] : []),
    null,
    { label: "Export all notes (.json)", action: exportBackup },
    { label: "Import notes (.json)", action: () => $("import-file").click() },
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
  if ($("dialog").open || event.target.closest("input, select, textarea, [contenteditable]")) return;
  if (!page) return;
  const key = event.key.toLowerCase();
  if ((event.metaKey || event.ctrlKey) && (key === "z" || key === "y")) {
    event.preventDefault();
    historyStep(key === "z" && !event.shiftKey);
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const shortcut = { p: "pen", e: "eraser", l: "lasso" }[key];
  if (shortcut) {
    tool = shortcut;
    renderTools();
  }
  if (key === "escape") paper.cancel();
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
  $("all-notes").onclick = () => selectFolder(null);
  $("new-folder").onclick = () => { if (library) void createFolder().catch(report); };
  $("new-note").onclick = $("empty-new").onclick = () => { void createNote().catch(report); };
  $("search").oninput = renderLibrary;
  $("note-menu").onclick = () => { if (activeNote) noteMenu($("note-menu"), activeNote); };
  $("backup").onclick = backupMenu;
  $("previous-page").onclick = () => changePage(settings.pageIndex - 1);
  $("next-page").onclick = () => changePage(settings.pageIndex + 1);
  $("page-select").onchange = event => changePage(Number(event.target.value));
  $("new-page").onclick = newNotePage;
  $("templates").onclick = templateMenu;
  $("undo").onclick = () => historyStep(true);
  $("redo").onclick = () => historyStep(false);
  $("clear").onclick = () => { void clearPage().catch(report); };
  $("zoom").onclick = () => paper.reset();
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
    tool = button.dataset.tool;
    renderTools();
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
  $("import-file").onchange = event => {
    const [file] = event.target.files;
    event.target.value = "";
    if (file) void importBackup(file).catch(report);
  };
  $("dialog-cancel").onclick = () => $("dialog").close("cancel");
  $("dialog-form").onsubmit = event => {
    const input = $("dialog-input");
    if (!input.required || input.value.trim()) return;
    event.preventDefault();
    input.setCustomValidity("Enter a name.");
    input.reportValidity();
  };
  $("dialog-input").oninput = event => event.target.setCustomValidity("");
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
    if (document.hidden) paper.finish();
    void library?.flush();
  });
  $("sidebar").addEventListener("scroll", () => closeMenu(), true);
  SMALL_SCREEN.addEventListener("change", event => { if (event.matches) setSidebar(true); });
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
