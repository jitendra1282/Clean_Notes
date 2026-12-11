"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");

async function canvasModule() {
  // canvas.js reads this media query when it loads. The verified methods use
  // explicit viewport fixtures and never construct a DOM or a canvas context.
  const previous = Object.getOwnPropertyDescriptor(globalThis, "matchMedia");
  globalThis.matchMedia = () => ({ matches: false });
  try {
    return await import("../canvas.js");
  } finally {
    if (previous) Object.defineProperty(globalThis, "matchMedia", previous);
    else delete globalThis.matchMedia;
  }
}

function makePageView(page, index, height, scale) {
  return {
    page,
    surface: {
      getBoundingClientRect() {
        const top = index * height * scale;
        return { left: 20, top, bottom: top + height * scale };
      },
    },
  };
}

test("TC-03: an interpolated boundary pair preserves x, pressure, and the continuous y coordinate", async () => {
  const { PaperCanvas } = await canvasModule();
  const { PAPER_HEIGHT: height } = await import("../attachments.js");
  const upper = makePageView({ id: "upper" }, 0, height, 1.5);
  const lower = makePageView({ id: "lower" }, 1, height, 1.5);
  const renderer = Object.assign(Object.create(PaperCanvas.prototype), {
    views: [upper, lower], fullScreen: true, baseScale: 1, zoom: 1.5,
  });
  const start = [100, height - 12, 0.25];
  const pen = {
    initial: start,
    previous: start,
    parts: [{ view: upper, index: 0, points: [start] }],
    rects: [],
  };

  renderer.addPenPoint({ pen }, {
    clientX: 20 + 148 * renderer.scale,
    clientY: (height + 36) * renderer.scale,
    pressure: 0.75,
  }, false);

  const [first, second] = pen.parts;
  assert.equal(pen.parts.length, 2);
  assert.equal(first.closed, true);
  assert.equal(second.view, lower);
  assert.deepEqual(first.points, [start, [112, height, 0.375]]);
  assert.deepEqual(second.points, [[112, 0, 0.375], [148, 36, 0.75]]);

  const [x, y, pressure] = second.points[0];
  assert.deepEqual(first.points.at(-1), [x, y + second.index * height, pressure]);
  assert.deepEqual(pen.previous, [148, height + 36, 0.75]);
});

test("TC-03: an upward sample remaps the upper endpoint from the lower page", async () => {
  const { PaperCanvas } = await canvasModule();
  const { PAPER_HEIGHT: height } = await import("../attachments.js");
  const upper = makePageView({}, 0, height, 1);
  const lower = makePageView({}, 1, height, 1);
  const renderer = Object.assign(Object.create(PaperCanvas.prototype), {
    views: [upper, lower], fullScreen: true, baseScale: 1, zoom: 1,
  });
  const start = [80, height + 20, 0.25];
  const pen = {
    initial: start,
    previous: start,
    parts: [{ view: lower, index: 1, points: [[80, 20, 0.25]] }],
    rects: [],
  };
  renderer.addPenPoint({ pen }, { clientX: 140, clientY: height - 20, pressure: 0.75 }, false);
  assert.deepEqual(pen.parts[0].points.at(-1), [100, 0, 0.5]);
  assert.equal(pen.parts[1].view, upper);
  assert.deepEqual(pen.parts[1].points, [[100, height, 0.5], [120, height - 20, 0.75]]);
});

test("TC-04: removing an interior view rebuilds page numbering and replaces its scroll anchor", async () => {
  const { PaperCanvas } = await canvasModule();
  const removed = [];
  const viewport = { clientWidth: 800, clientHeight: 600, focus() {} };
  const views = ["first", "middle", "last"].map(id => ({
    page: { id },
    frame: { dataset: {} },
    badge: {},
    deleteButton: {
      setAttribute(key, value) { this[key] = value; },
    },
    sheet: { remove() { removed.push(id); } },
  }));
  const anchor = { view: views[1] };
  const renderer = Object.assign(Object.create(PaperCanvas.prototype), {
    viewport,
    views: [...views],
    anchorAt: () => anchor,
    placeAnchor(next) { this.anchoredView = next.view; },
    syncScroll(index) { this.focusIndex = index; },
  });

  renderer.removePage(views[1].page, 1);

  assert.deepEqual(removed, ["middle"]);
  assert.deepEqual(renderer.views.map(view => view.page.id), ["first", "last"]);
  assert.deepEqual(renderer.views.map(view => view.badge.textContent), ["Page 1 of 2", "Page 2 of 2"]);
  assert.equal(views[2].frame.dataset.pageBreak, "Page 1 | Page 2");
  assert.equal(views[2].deleteButton["aria-label"], "Delete page 2");
  assert.equal(renderer.anchoredView, views[2]);
  assert.equal(renderer.focusIndex, 1);
});

test("TC-07: a new stroke postpones the one-second save and a forced flush commits pending ink", async t => {
  const { Library, put } = await import("../db.js");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const writes = [];
  const states = [];
  const library = new Library(null, state => states.push(state));
  // Replace only the transaction boundary. Queueing and timers are production code.
  library.write = async changes => writes.push(changes);
  const edit = value => library.save([put("pages", { id: "page", value })]);

  library.beginInk();
  edit("first letter");
  library.endInk();
  t.mock.timers.tick(999);
  assert.equal(writes.length, 0);
  library.beginInk();
  t.mock.timers.tick(1000);
  assert.equal(writes.length, 0);
  edit("two letters");
  library.endInk();
  t.mock.timers.tick(1000);
  await Promise.resolve();
  assert.equal(writes[0][0].value.value, "two letters");
  assert.equal(states.at(-1), "saved");

  library.beginInk();
  edit("three letters");
  library.endInk();
  await library.flushNow();
  assert.equal(writes[1][0].value.value, "three letters");
  assert.equal(library.pending.size, 0);
});

test("TC-10: a nested store-only ZIP has valid offsets, size fields, CRC, and a directory entry", async () => {
  const { zipFiles } = await import("../zip.js");
  const filename = "DBMS/Lecture1.pdf";
  const archive = await zipFiles([
    { name: "DBMS/" },
    { name: filename, data: new Blob(["123456789"]) },
  ]);
  const bytes = new Uint8Array(await archive.arrayBuffer());
  const binary = new DataView(bytes.buffer);
  const text = (start, size) => new TextDecoder().decode(bytes.subarray(start, start + size));
  const u16 = offset => binary.getUint16(offset, true);
  const u32 = offset => binary.getUint32(offset, true);
  const eocd = bytes.length - 22;

  assert.equal(archive.type, "application/zip");
  assert.deepEqual([...bytes.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
  assert.deepEqual([...bytes.subarray(eocd, eocd + 4)], [0x50, 0x4b, 0x05, 0x06]);
  assert.equal(u16(eocd + 10), 2);
  const central = u32(eocd + 16);
  assert.equal(central + u32(eocd + 12), eocd);
  assert.equal(u32(central), 0x02014b50);
  assert.equal(u32(central + 38) & 0x10, 0x10);
  const fileRecord = central + 46 + u16(central + 28);
  assert.equal(u32(fileRecord), 0x02014b50);
  assert.equal(text(fileRecord + 46, u16(fileRecord + 28)), filename);

  const local = u32(fileRecord + 42);
  assert.equal(u32(local), 0x04034b50);
  assert.equal(u16(local + 6) & 0x0800, 0x0800);
  assert.equal(u16(local + 8), 0);
  assert.equal(u32(local + 14), 0xcbf43926); // Known CRC-32 of the ASCII fixture.
  assert.equal(u32(fileRecord + 16), u32(local + 14));
  assert.equal(u32(local + 18), 9);
  assert.equal(u32(local + 22), 9);
  assert.equal(text(local + 30, u16(local + 26)), filename);
  assert.equal(text(local + 30 + u16(local + 26), 9), "123456789");
});

test("TC-11: an editable backup round-trips and rejects an invalid page reference", async () => {
  const { backupDocument, parseBackup } = await import("../db.js");
  const subject = { id: "1".repeat(32), name: "DBMS" };
  const page = { id: "2".repeat(32), template: "ruled", strokes: [], items: [], undo: [], redo: [] };
  const note = {
    id: "3".repeat(32),
    title: "Lecture 1",
    folderId: subject.id,
    modified: 1_700_000_000_000,
    pageIds: [page.id],
  };
  const document = backupDocument([subject], [note], [page]);
  assert.equal(document.format, "clean-notes");
  assert.equal(document.version, 3);
  assert.deepEqual(parseBackup(JSON.stringify(document)), { folders: [subject], notes: [note], pages: [page] });
  assert.throws(() => parseBackup("{unfinished"), /valid Clean Notes backup/);
  assert.throws(() => parseBackup(JSON.stringify({ ...document, pages: [] })), /valid Clean Notes backup/);
});
