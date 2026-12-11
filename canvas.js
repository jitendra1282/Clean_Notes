import {
  PAPER_WIDTH, PAPER_HEIGHT, MIN_TEXT_HEIGHT, MIN_TEXT_WIDTH, TEXT_PADDING, TEXT_SIZES,
  drawItems, fitTextBox, inkColor, itemHeight, textLayout,
} from "./attachments.js";

export const MIN_ZOOM = .5;
export const MAX_ZOOM = 3;
const ZOOM_STEP = 25;
const ZOOM_DURATION = 140;
const REDUCED_MOTION = matchMedia("(prefers-reduced-motion: reduce)");

const MM_TO_PX = 96 / 25.4;
const ERASER_RADIUS = 11;
const TRACE_CACHE = new WeakMap();
const PAPER_BACKGROUNDS = new Map();
const PAPER_COLORS = { light: "#FAF9F6", dark: "#16181D", print: "#ffffff" };

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const midpoint = (a, b) => a.map((value, index) => (value + b[index]) / 2);
const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

function radius(width, pressure) {
  return width * MM_TO_PX * (.36 + .64 * pressure) / 2;
}

function appendCurve(start, control, end, append) {
  const steps = Math.max(1, Math.ceil((distance(start, control) + distance(control, end)) / 3));
  for (let step = 1; step <= steps; step++) {
    const t = step / steps;
    const u = 1 - t;
    append(start.map((value, index) => u * u * value + 2 * u * t * control[index] + t * t * end[index]));
  }
}

// Each sample becomes a quadratic control point between the neighboring midpoints.
function traceStroke(stroke) {
  if (TRACE_CACHE.has(stroke)) return TRACE_CACHE.get(stroke);
  const { points } = stroke;
  const trace = [points[0]];
  let last = points[0];
  for (let index = 0; index < points.length - 1; index++) {
    const next = midpoint(points[index], points[index + 1]);
    appendCurve(last, points[index], next, point => trace.push(point));
    last = next;
  }
  if (points.length > 1) {
    const end = points.at(-1);
    appendCurve(last, end, end, point => trace.push(point));
  }
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of trace) {
    bounds[0] = Math.min(bounds[0], x);
    bounds[1] = Math.min(bounds[1], y);
    bounds[2] = Math.max(bounds[2], x);
    bounds[3] = Math.max(bounds[3], y);
  }
  const result = { trace, bounds };
  TRACE_CACHE.set(stroke, result);
  return result;
}

function dot(ctx, point, width) {
  const size = radius(width, point[2]);
  ctx.moveTo(point[0] + size, point[1]);
  ctx.arc(point[0], point[1], size, 0, 2 * Math.PI);
}

function drawStroke(ctx, { points, color, width }, theme, painted = -1, to = points.length) {
  const ink = inkColor(color, theme);
  ctx.strokeStyle = ink;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const from = Math.max(0, painted);
  let start = from ? midpoint(points[from - 1], points[from]) : points[0];
  let lineWidth = 0;
  for (let index = from; index < to; index++) {
    const control = points[index];
    const end = index + 1 < points.length ? midpoint(control, points[index + 1]) : control;
    if (distance(start, control) || distance(control, end)) {
      // Use the pressure at the midpoint of the curve for its nib width.
      const nextWidth = 2 * radius(width, (start[2] + 2 * control[2] + end[2]) / 4);
      if (nextWidth !== lineWidth) {
        if (lineWidth) ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(start[0], start[1]);
        ctx.lineWidth = lineWidth = nextWidth;
      }
      ctx.quadraticCurveTo(control[0], control[1], end[0], end[1]);
    }
    start = end;
  }
  if (lineWidth) ctx.stroke();
  if (painted < 0) {
    ctx.fillStyle = ink;
    ctx.beginPath();
    dot(ctx, points[0], width);
    ctx.fill();
  }
}

function drawPaper(ctx, template, theme, color = PAPER_COLORS[theme]) {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, PAPER_WIDTH, PAPER_HEIGHT);
  const dark = theme === "dark";
  if (template === "dots") {
    ctx.fillStyle = dark ? "#424b5b" : "#c8d1e0";
    ctx.beginPath();
    for (let y = 20; y < PAPER_HEIGHT - 12; y += 20) {
      for (let x = 20; x < PAPER_WIDTH; x += 20) {
        ctx.moveTo(x + .9, y);
        ctx.arc(x, y, .9, 0, Math.PI * 2);
      }
    }
    ctx.fill();
  }
  if (template === "ruled" || template === "cornell") {
    ctx.strokeStyle = dark ? "#343d4d" : "#d7dfea";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = 72.5; y < PAPER_HEIGHT - 24; y += 28) {
      ctx.moveTo(24, y);
      ctx.lineTo(PAPER_WIDTH - 24, y);
    }
    ctx.stroke();
  }
  if (template === "cornell") {
    ctx.strokeStyle = dark ? "#905968" : "#dca5ac";
    ctx.beginPath();
    ctx.moveTo(190.5, 44);
    ctx.lineTo(190.5, PAPER_HEIGHT - 36);
    ctx.stroke();
  }
}

function paperBackground(template, theme, fullScreen) {
  const color = fullScreen && theme === "dark" ? "#000000" : PAPER_COLORS[theme];
  const key = `${template}:${theme}:${color}`;
  if (!PAPER_BACKGROUNDS.has(key)) {
    const canvas = document.createElement("canvas");
    canvas.width = PAPER_WIDTH;
    canvas.height = PAPER_HEIGHT;
    drawPaper(canvas.getContext("2d", { alpha: false }), template, theme, color);
    PAPER_BACKGROUNDS.set(key, `url("${canvas.toDataURL()}")`);
    canvas.width = canvas.height = 1;
  }
  return PAPER_BACKGROUNDS.get(key);
}

function drawInk(ctx, page, theme, excluded) {
  for (const stroke of page.strokes) {
    if (!excluded?.has(stroke)) drawStroke(ctx, stroke, theme);
  }
}

function pointDistanceSquared(point, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length ? clamp(((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length, 0, 1) : 0;
  return (point[0] - a[0] - dx * t) ** 2 + (point[1] - a[1] - dy * t) ** 2;
}

function segmentOrientation(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function overlaps(a, b, bounds, margin = 0) {
  return Math.max(a[0], b[0]) + margin >= bounds[0] && Math.min(a[0], b[0]) - margin <= bounds[2]
    && Math.max(a[1], b[1]) + margin >= bounds[1] && Math.min(a[1], b[1]) - margin <= bounds[3];
}

function sweptDistanceSquared(a, b, c, d) {
  if (overlaps(a, b, [Math.min(c[0], d[0]), Math.min(c[1], d[1]), Math.max(c[0], d[0]), Math.max(c[1], d[1])])
    && segmentOrientation(a, b, c) * segmentOrientation(a, b, d) <= 0
    && segmentOrientation(c, d, a) * segmentOrientation(c, d, b) <= 0) return 0;
  return Math.min(pointDistanceSquared(a, c, d), pointDistanceSquared(b, c, d),
    pointDistanceSquared(c, a, b), pointDistanceSquared(d, a, b));
}

function erasedBy(stroke, start, end) {
  const { trace, bounds } = traceStroke(stroke);
  if (!overlaps(start, end, bounds, ERASER_RADIUS + radius(stroke.width, 1))) return false;
  return trace.some((point, index) => {
    const previous = trace[Math.max(0, index - 1)];
    const margin = ERASER_RADIUS + radius(stroke.width, Math.max(point[2], previous[2]));
    return sweptDistanceSquared(start, end, previous, point) <= margin * margin;
  });
}

export function pointInPolygon(point, polygon) {
  const [x, y] = point;
  let inside = false;
  for (let index = 0, last = polygon.length - 1; index < polygon.length; last = index++) {
    const [ax, ay] = polygon[index];
    const [bx, by] = polygon[last];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

export class PaperCanvas {
  constructor(viewport, callbacks) {
    this.viewport = viewport;
    this.stack = viewport.querySelector(".page-stack");
    this.addButton = viewport.querySelector(".add-page");
    this.actions = document.getElementById("item-actions");
    this.callbacks = callbacks;
    this.theme = "light";
    this.fullScreen = false;
    this.zoom = 1;
    this.baseScale = 1;
    this.views = [];
    this.mounted = new Set();
    this.pointers = new Map();
    this.tool = "pen";
    this.frame = 0;
    this.zoomFrame = 0;
    this.fitPending = false;
    this.lastScrollTop = this.lastScrollLeft = 0;
    this.resolution = window.devicePixelRatio || 1;
    this.selection = document.createElement("div");
    this.selection.className = "item-selection";
    for (const edge of ["nw", "ne", "sw", "se", "e", "s"]) {
      const handle = document.createElement("span");
      handle.className = "resize-handle";
      handle.dataset.handle = edge;
      this.selection.append(handle);
    }
    for (const edge of ["top", "right", "bottom", "left"]) {
      const border = document.createElement("span");
      border.className = `move-border move-${edge}`;
      border.dataset.handle = "move";
      this.selection.append(border);
    }
    const grip = document.createElement("span");
    grip.className = "move-handle";
    grip.dataset.handle = "move";
    grip.title = "Move text box";
    grip.append(this.callbacks.moveIcon());
    this.selection.append(grip);
    this.textInput = document.createElement("textarea");
    this.textInput.className = "inline-text";
    this.textInput.setAttribute("aria-label", "Edit text box");
    this.textInput.hidden = true;
    this.selection.append(this.textInput);

    this.selection.addEventListener("pointerdown", event => this.downOnHandle(event));
    this.textInput.addEventListener("pointerdown", event => event.stopPropagation());
    this.textInput.addEventListener("input", () => this.previewText());
    this.textInput.addEventListener("blur", event => {
      if (!this.actions.contains(event.relatedTarget)) this.finishText();
    });
    this.textInput.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (this.finishText()) this.select(null);
    });

    const refit = () => this.fit();
    new ResizeObserver(refit).observe(viewport.parentElement);
    window.addEventListener("resize", refit);
    window.addEventListener("orientationchange", refit);
    viewport.addEventListener("scroll", () => {
      if (viewport.scrollTop === this.lastScrollTop && viewport.scrollLeft === this.lastScrollLeft) return;
      this.stopZoom();
      this.syncScroll();
    }, { passive: true });
    viewport.addEventListener("pointerdown", event => this.down(event), { passive: false });
    viewport.addEventListener("touchstart", event => {
      if (this.views.length && this.tool !== "select"
        && !event.target.closest("button, textarea, [data-handle]")) event.preventDefault();
    }, { passive: false });
    viewport.addEventListener("pointermove", event => this.move(event));
    viewport.addEventListener("pointerrawupdate", event => this.raw(event));
    viewport.addEventListener("pointerup", event => this.up(event));
    viewport.addEventListener("pointercancel", event => this.up(event, true));
    viewport.addEventListener("lostpointercapture", event => this.up(event, true));
    viewport.addEventListener("pointerleave", () => {
      if (this.active) return;
      this.hover = null;
      this.schedule();
    });
    for (const type of ["gesturestart", "gesturechange", "gestureend"]) {
      viewport.addEventListener(type, event => event.preventDefault(), { passive: false });
    }
    viewport.addEventListener("wheel", event => this.wheel(event), { passive: false });
  }

  get scale() {
    return this.baseScale * this.zoom;
  }

  get minimumZoom() {
    return this.fullScreen ? 1 : MIN_ZOOM;
  }

  get interacting() {
    return Boolean(this.active || this.drag || this.pan || this.pointers.size);
  }

  createCanvas(className) {
    const canvas = document.createElement("canvas");
    canvas.className = className;
    canvas.width = Math.round(PAPER_WIDTH * this.resolution);
    canvas.height = Math.round(PAPER_HEIGHT * this.resolution);
    canvas.setAttribute("aria-hidden", "true");
    return canvas;
  }

  canvasContext(canvas) {
    const ctx = canvas.getContext("2d");
    ctx.setTransform(canvas.width / PAPER_WIDTH, 0, 0, canvas.height / PAPER_HEIGHT, 0, 0);
    return ctx;
  }

  showPages(pages, index = 0) {
    this.stopZoom();
    this.cancel();
    this.pointers.clear();
    this.gesture = this.pan = null;
    this.viewport.classList.remove("panning");
    this.touchBlocked = false;
    this.select(null);
    for (const view of this.mounted) this.unmount(view);
    this.stack.replaceChildren(this.addButton);
    this.views = [];
    for (const page of pages) this.appendPage(page, false);
    this.updateBadges();
    if (pages.length) {
      this.zoom = 1;
      this.viewWidth = 0;
      this.fit();
      this.callbacks.zoom(this.zoom);
      this.goTo(index);
    }
  }

  appendPage(page, update = true) {
    const sheet = document.createElement("section");
    const header = document.createElement("div");
    const badge = document.createElement("span");
    const frame = document.createElement("div");
    const surface = document.createElement("div");
    const items = document.createElement("div");
    const imageTags = document.createElement("div");
    sheet.className = "note-sheet";
    header.className = "page-header";
    badge.className = "page-badge";
    frame.className = "page-frame";
    surface.className = "paper";
    items.className = "page-items";
    imageTags.className = "image-tags";
    surface.append(items, imageTags);
    frame.append(surface);
    const deleteButton = this.callbacks.deleteButton(page);
    header.append(badge, deleteButton);
    sheet.append(header, frame);
    const view = { page, sheet, header, badge, deleteButton, frame, surface, items, imageTags, dirty: true };
    this.views.push(view);
    this.stack.insertBefore(sheet, this.addButton);
    if (update) {
      if (!this.active?.pen) this.paintPage(view);
      this.updateBadges();
      this.schedule();
    }
  }

  updateBadges() {
    const total = this.views.length;
    this.views.forEach((view, index) => {
      const number = index + 1;
      view.badge.textContent = `Page ${number} of ${total}`;
      if (index > 0) view.frame.dataset.pageBreak = `Page ${index} | Page ${number}`;
      else delete view.frame.dataset.pageBreak;
      view.deleteButton.disabled = total <= 1;
      view.deleteButton.setAttribute("aria-label", `Delete page ${number}`);
      view.deleteButton.title = total > 1 ? "Delete page" : "Keep at least one page";
    });
  }

  removePage(page, activeIndex) {
    const index = this.views.findIndex(view => view.page === page);
    if (index < 0) return;
    this.stopZoom();
    const point = [this.viewport.clientWidth / 2, this.viewport.clientHeight / 2];
    const anchor = this.anchorAt(point);
    const [view] = this.views.splice(index, 1);
    if (this.selected?.view === view) this.select(null);
    if (view.ink) this.unmount(view);
    view.sheet.remove();
    this.updateBadges();
    if (anchor.view === view) anchor.view = this.views[index];
    this.placeAnchor(anchor, point);
    this.syncScroll(activeIndex);
    this.viewport.focus({ preventScroll: true });
  }

  updatePage(page, appendedStrokes) {
    const view = this.views.find(item => item.page === page);
    if (!view) return;
    if (appendedStrokes && view.ink && !view.dirty) {
      for (const stroke of appendedStrokes) drawStroke(view.ink, stroke, this.theme);
    } else view.dirty = true;
    if (this.selected?.view === view && !page.items.some(item => item.id === this.selected.id)) this.select(null);
    this.schedule();
  }

  setTool(tool, color, width, pencilOnly) {
    if (this.tool !== tool && tool !== "select") this.select(null);
    this.tool = tool;
    this.color = color;
    this.width = width;
    this.pencilOnly = pencilOnly;
    this.viewport.dataset.tool = tool;
    this.hover = null;
    this.schedule();
  }

  setTheme(dark) {
    const theme = dark ? "dark" : "light";
    if (theme === this.theme) return;
    this.theme = theme;
    for (const view of this.mounted) view.dirty = true;
    this.schedule();
  }

  indexAt(y) {
    let first = 0;
    let last = this.views.length - 1;
    while (first < last) {
      const middle = Math.floor((first + last) / 2);
      const frame = this.views[middle].frame;
      const next = this.views[middle + 1].frame;
      const boundary = (frame.offsetTop + PAPER_HEIGHT * this.scale + next.offsetTop) / 2;
      if (y < boundary) last = middle;
      else first = middle + 1;
    }
    return first;
  }

  paperLeft(width) {
    return Math.max(this.fullScreen ? 0 : 16, (width - PAPER_WIDTH * this.scale) / 2);
  }

  anchorAt([x, y], width = this.viewport.clientWidth) {
    const index = this.indexAt(this.viewport.scrollTop + y);
    const view = this.views[index];
    return {
      view, x: (this.viewport.scrollLeft + x - this.paperLeft(width)) / this.scale,
      y: (this.viewport.scrollTop + y - view.frame.offsetTop) / this.scale,
    };
  }

  placeAnchor(anchor, [x, y]) {
    if (!anchor.view) return;
    this.viewport.scrollLeft = this.paperLeft(this.viewport.clientWidth) + anchor.x * this.scale - x;
    this.viewport.scrollTop = anchor.view.frame.offsetTop + anchor.y * this.scale - y;
  }

  sizePages() {
    this.stack.style.setProperty("--paper-scale", this.scale);
    this.stack.style.setProperty("--sheet-width", `${PAPER_WIDTH * this.scale}px`);
    this.stack.style.setProperty("--sheet-height", `${PAPER_HEIGHT * this.scale}px`);
  }

  setFullScreen(active, updateLayout) {
    const { clientWidth, clientHeight, scrollTop } = this.viewport;
    const y = scrollTop === 0 ? 0 : clientHeight / 2;
    const anchor = this.views.length && this.anchorAt([clientWidth / 2, y]);
    this.fullScreen = active;
    if (active ? this.zoom !== 1 : this.zoom < this.minimumZoom) {
      this.zoom = 1;
      this.callbacks.zoom(this.zoom);
    }
    updateLayout();
    for (const view of this.mounted) view.dirty = true;
    this.fit(anchor, y === 0);
  }

  fit(centerAnchor, alignTop = false) {
    const { clientWidth: width, clientHeight: height } = this.viewport;
    if (!width || !height || !this.views.length) return;
    this.fitPending = false;
    if (!centerAnchor) {
      if (width === this.viewWidth && height === this.viewHeight) return;
      // Safari can resize the visible area while the Pencil or a finger is down.
      if (this.interacting) {
        this.fitPending = true;
        return;
      }
    }
    const top = this.fullScreen ? 0 : 12;
    const anchor = centerAnchor || (this.viewWidth && this.anchorAt([this.viewWidth / 2, top], this.viewWidth));
    const requestedZoom = this.zoomTarget;
    this.stopZoom();
    if (this.viewWidth) {
      this.gesture = this.pan = null;
      this.touchBlocked = this.pointers.size > 0;
      this.viewport.classList.remove("panning");
    }
    const gutter = this.fullScreen ? 0 : width > 700 ? 112 : 32;
    this.baseScale = Math.max(.05, (width - gutter) / PAPER_WIDTH);
    this.viewWidth = width;
    this.viewHeight = height;
    this.sizePages();
    if (anchor) this.placeAnchor(anchor, [width / 2, centerAnchor && !alignTop ? height / 2 : top]);
    this.syncScroll();
    if (requestedZoom !== undefined) this.animateZoom(requestedZoom);
  }

  goTo(index) {
    const view = this.views[index];
    if (!view) return;
    this.stopZoom();
    this.viewport.scrollTop = view.sheet.offsetTop - (this.fullScreen ? 0 : 12);
    this.syncScroll(index);
  }

  reset() {
    this.animateZoom(1);
  }

  stepZoom(direction) {
    const current = this.zoomTarget ?? this.zoom;
    this.animateZoom((Math.round(current * 100) + direction * ZOOM_STEP) / 100);
  }

  stopZoom() {
    if (this.zoomFrame) cancelAnimationFrame(this.zoomFrame);
    this.zoomFrame = 0;
    this.zoomTarget = undefined;
  }

  animateZoom(target) {
    if (!this.views.length || this.active || this.drag) return;
    target = clamp(target, this.minimumZoom, MAX_ZOOM);
    this.stopZoom();
    const from = this.zoom;
    if (target === from) return;
    const center = [this.viewport.clientWidth / 2, this.viewport.clientHeight / 2];
    const anchor = this.anchorAt(center);
    if (REDUCED_MOTION.matches) {
      this.applyZoom(target, anchor, center);
      return;
    }
    this.zoomTarget = target;
    const start = performance.now();
    const advance = time => {
      const progress = clamp((time - start) / ZOOM_DURATION, 0, 1);
      const zoom = progress === 1 ? target : from + (target - from) * (1 - (1 - progress) ** 3);
      this.applyZoom(zoom, anchor, center);
      if (progress < 1) this.zoomFrame = requestAnimationFrame(advance);
      else this.stopZoom();
    };
    this.zoomFrame = requestAnimationFrame(advance);
  }

  zoomAt(nextZoom, from, to = from) {
    const anchor = this.anchorAt(from);
    this.applyZoom(clamp(nextZoom, this.minimumZoom, MAX_ZOOM), anchor, to);
  }

  applyZoom(zoom, anchor, position) {
    this.zoom = zoom;
    this.sizePages();
    this.placeAnchor(anchor, position);
    this.syncScroll();
    this.callbacks.zoom(zoom);
  }

  syncScroll(index) {
    this.lastScrollTop = this.viewport.scrollTop;
    this.lastScrollLeft = this.viewport.scrollLeft;
    if (!this.views.length) return;
    if (this.active?.pen) this.active.pen.rects.length = 0;
    if (!this.active && !this.drag) {
      const current = index ?? this.indexAt(this.viewport.scrollTop + this.viewport.clientHeight / 2);
      this.callbacks.focus(this.views[current].page);
    }
    this.hover = null;
    this.schedule();
  }

  scroll(dx, dy) {
    this.viewport.scrollBy(dx, dy);
    this.syncScroll();
  }

  wheel(event) {
    event.preventDefault();
    if (!this.views.length || this.active || this.drag) return;
    this.stopZoom();
    const multiplier = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.viewport.clientHeight : 1;
    if (event.ctrlKey || event.metaKey) {
      this.zoomAt(this.zoom * Math.exp(-event.deltaY * multiplier * .006), this.local(event));
    } else {
      this.scroll(event.deltaX * multiplier, event.deltaY * multiplier);
    }
  }

  local(event) {
    const box = this.viewport.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  }

  viewAt(event) {
    const y = this.local(event)[1] + this.viewport.scrollTop;
    const view = this.views[this.indexAt(y)];
    if (view && this.inPaper(this.point(view, event, false))) return view;
    return null;
  }

  point(view, event, restrict = true, pressure = event.pressure) {
    const box = view.surface.getBoundingClientRect();
    const x = (event.clientX - box.left) / this.scale;
    const y = (event.clientY - box.top) / this.scale;
    return restrict
      ? [clamp(x, 0, PAPER_WIDTH), clamp(y, 0, PAPER_HEIGHT), clamp(pressure, 0, 1)]
      : [x, y, clamp(pressure, 0, 1)];
  }

  inPaper([x, y]) {
    return x >= 0 && x <= PAPER_WIDTH && y >= 0 && y <= PAPER_HEIGHT;
  }

  insertionY(page) {
    const view = this.views.find(item => item.page === page);
    if (!view) return 32;
    const top = this.viewport.scrollTop - view.frame.offsetTop;
    return clamp(top / this.scale + 32, 32, PAPER_HEIGHT - 32);
  }

  itemAt(view, [x, y]) {
    for (let index = view.page.items.length - 1; index >= 0; index--) {
      const item = view.page.items[index];
      if (x >= item.x && x <= item.x + item.width && y >= item.y && y <= item.y + itemHeight(item)) return item;
    }
    return null;
  }

  get selectedPage() {
    return this.selected?.view.page;
  }

  get selectedItem() {
    return this.selectedPage?.items.find(item => item.id === this.selected.id);
  }

  select(page, item) {
    if (item?.id !== this.selected?.id || (item && page !== this.selectedPage)) {
      if (!this.finishText()) return;
      this.lastTap = null;
    }
    this.selected = item ? { view: this.views.find(view => view.page === page), id: item.id } : null;
    if (this.selected) this.callbacks.focus(page);
    else {
      this.actions.hidden = true;
      this.selection.remove();
    }
    this.schedule();
  }

  deselect() {
    const image = this.selectedItem?.type === "image";
    this.select(null);
    if (image) {
      this.callbacks.resumeDrawing();
      this.viewport.focus({ preventScroll: true });
    }
  }

  tapItem(view, item, event) {
    if (!item) {
      this.deselect();
      return;
    }
    const previous = this.lastTap;
    this.select(view.page, item);
    if (item.type !== "text") return;
    const position = this.local(event);
    if (previous?.item === item && previous.view === view
      && event.timeStamp - previous.time < 360 && distance(position, previous.position) < 25) {
      this.lastTap = null;
      this.startText();
    } else {
      this.lastTap = { item, view, time: event.timeStamp, position };
    }
  }

  startText() {
    const item = this.selectedItem;
    const view = this.selected?.view;
    if (this.editing || item?.type !== "text" || !view?.ink) return;
    this.stopZoom();
    this.textInput.value = item.text;
    this.editing = { view, item, size: item.size, preview: item };
    this.previewText();
    this.renderSelection();
    this.textInput.focus({ preventScroll: true });
    this.textInput.setSelectionRange(item.text.length, item.text.length);
  }

  previewText() {
    if (!this.editing) return;
    const { item, size } = this.editing;
    const preview = fitTextBox({ ...item, size, text: this.textInput.value });
    if (preview) this.editing.preview = preview;
    this.schedule();
  }

  finishText() {
    if (!this.editing) return true;
    const { item, size, view } = this.editing;
    const next = fitTextBox({ ...item, size, text: this.textInput.value });
    if (!next) {
      this.callbacks.textOverflow();
      return false;
    }
    this.editing = null;
    this.textInput.hidden = true;
    const node = view.nodes?.get(item.id);
    if (node) node.hidden = false;
    if (next.text !== item.text || next.size !== item.size) this.callbacks.changeText(view.page, item, next);
    this.schedule();
    return true;
  }

  changeTextSize(size) {
    const item = this.selectedItem;
    if (!item || item.type !== "text") return;
    if (this.editing) {
      this.editing.size = size;
      this.previewText();
      return;
    }
    if (item.size === size) return;
    const next = fitTextBox({ ...item, size });
    if (next) this.callbacks.changeText(this.selectedPage, item, next);
    else this.callbacks.textOverflow();
  }

  downOnHandle(event) {
    const handle = event.target.closest("[data-handle]")?.dataset.handle;
    if (!handle) return;
    event.stopPropagation();
    event.preventDefault();
    if (event.button !== 0 || this.active || this.drag || this.gesture || this.editing) return;
    const item = this.selectedItem;
    const view = this.selected?.view;
    if (!item || !view) return;
    this.stopZoom();
    this.viewport.setPointerCapture(event.pointerId);
    this.lastTap = null;
    this.drag = {
      id: event.pointerId, touch: event.pointerType === "touch", view, item, handle,
      point: this.point(view, event, false),
    };
  }

  down(event) {
    if (!this.views.length || event.target.closest("button")
      || (event.pointerType !== "touch" && event.button !== 0 && event.button !== 1)) return;
    if (this.drag?.handle) return;
    if (this.editing) {
      event.preventDefault();
      if (this.finishText()) this.select(null);
      return;
    }
    event.preventDefault();
    this.viewport.setPointerCapture(event.pointerId);
    this.stopZoom();
    const touch = event.pointerType === "touch";
    if (touch) {
      const position = this.local(event);
      this.pointers.set(event.pointerId, { position, start: position });
      if ((this.active && !this.active.touch) || (this.drag && !this.drag.touch)) {
        this.touchBlocked = true;
        return;
      }
      if (this.pointers.size >= 2) {
        this.cancel();
        this.touchBlocked = true;
        this.gesture = this.gesturePosition();
        return;
      }
      if (this.touchBlocked) return;
    } else {
      if ((this.active && !this.active.touch) || (this.drag && !this.drag.touch)) return;
      if (this.active || this.drag) this.cancel();
      this.gesture = null;
      this.touchBlocked = this.pointers.size > 0;
    }

    if (event.button === 1 || (this.space && event.pointerType === "mouse")) {
      this.pan = { id: event.pointerId, position: this.local(event) };
      this.viewport.classList.add("panning");
      return;
    }
    let view = this.viewAt(event);
    let overflow;
    const pressure = event.pressure || .5;
    if (!view && this.tool === "pen" && (!touch || !this.pencilOnly)) {
      const last = this.views.at(-1);
      const point = this.point(last, event, false, pressure);
      if (point[0] >= 0 && point[0] <= PAPER_WIDTH && point[1] > PAPER_HEIGHT) {
        overflow = { view: last, point: [point[0], clamp(point[1] - PAPER_HEIGHT, 0, PAPER_HEIGHT), point[2]] };
      }
    }
    if (!view && !overflow) {
      this.deselect();
      return;
    }
    const point = overflow?.point ?? this.point(view, event, true, pressure);
    const hit = overflow ? null : this.itemAt(view, point);
    const dismissImage = !overflow && this.selectedItem?.type === "image" && !hit;
    const canSelect = this.tool === "select" || (touch && this.pencilOnly);
    const canDrag = canSelect || (event.pointerType === "mouse" && this.tool === "pen");
    if (hit?.type === "image" && ((canDrag && hit === this.selectedItem) || (this.tool === "select" && !touch))) {
      this.select(view.page, hit);
      this.drag = { id: event.pointerId, touch, view, item: hit, point };
      return;
    }
    if (touch && canSelect) {
      this.pointers.get(event.pointerId).tap = { view, hit };
      return;
    }
    if (this.tool !== "select") this.callbacks.beginInk();
    if (overflow) view = this.extendPaper(overflow.view);
    const tapItem = this.tool === "select" || (this.tool === "pen" && (hit?.type === "text" || event.pointerType !== "pen"))
      ? hit : null;
    this.callbacks.focus(view.page);
    if (this.tool === "select" && !tapItem) {
      this.deselect();
      return;
    }
    if (dismissImage) this.deselect();
    else if (!tapItem || tapItem !== this.selectedItem) this.select(null);
    this.active = {
      id: event.pointerId, view, touch, tool: this.tool, color: this.color, width: this.width,
      tapItem, dismissImage, points: [point], removed: new Set(), time: event.timeStamp,
    };
    if (this.tool === "pen") {
      const index = this.views.indexOf(view);
      const initialY = index * PAPER_HEIGHT + point[1];
      const initial = [point[0], initialY, point[2]];
      this.active.pen = {
        initial, previous: initial, fromOverflow: !!overflow, originIndex: overflow ? index - 1 : index,
        parts: [{ view, index, points: [point], painted: -1 }],
        rects: [], previewViews: new Set(), paintedParts: 0,
      };
    }
    this.hover = { view, point };
    if (this.tool === "eraser") this.erase(point, point);
    this.schedule();
  }

  extendPaper(previous) {
    this.callbacks.overflowPage(previous.page.template);
    return this.views.at(-1);
  }

  penPoint(pen, event, pressure) {
    const rectAt = index => pen.rects[index] ??= this.views[index].surface.getBoundingClientRect();
    const { clientX, clientY } = event;
    if (pen.fromOverflow && !this.fullScreen) {
      const rect = rectAt(pen.originIndex);
      return [(clientX - rect.left) / this.scale,
        Math.max(0, (clientY - rect.top) / this.scale + pen.originIndex * PAPER_HEIGHT), clamp(pressure, 0, 1)];
    }
    let index = pen.parts.at(-1).index;
    let rect = rectAt(index);
    if (clientY < rect.top || clientY > rect.bottom) {
      let first = 0;
      let last = this.views.length - 1;
      while (first < last) {
        const middle = Math.floor((first + last) / 2);
        if (clientY <= rectAt(middle).bottom) last = middle;
        else first = middle + 1;
      }
      index = first;
      rect = rectAt(index);
    }
    const x = (clientX - rect.left) / this.scale;
    let y = Math.max(0, index * PAPER_HEIGHT + (clientY - rect.top) / this.scale);
    if (index > 0 && clientY < rect.top) {
      const boundary = index * PAPER_HEIGHT;
      y = pen.previous[1] <= boundary ? boundary + .01 : boundary;
    }
    return [x, y, clamp(pressure, 0, 1)];
  }

  addPenPoint(active, event, ending) {
    const pen = active.pen;
    const previous = pen.previous;
    const point = this.penPoint(pen, event, ending ? previous[2] : event.pressure || .5);
    if ((active.tapItem || active.dismissImage) && distance(pen.initial, point) * this.scale > 4) {
      active.tapItem = null;
      active.dismissImage = false;
    }
    const length = distance(previous, point);
    if (length < .18 && (length === 0 || Math.abs(previous[2] - point[2]) < .025)) return;

    let part = pen.parts.at(-1);
    while (point[1] > (part.index + 1) * PAPER_HEIGHT || point[1] < part.index * PAPER_HEIGHT) {
      const down = point[1] > previous[1];
      const edge = down ? PAPER_HEIGHT : 0;
      const boundary = part.index * PAPER_HEIGHT + edge;
      const fraction = (boundary - previous[1]) / (point[1] - previous[1]);
      const x = clamp(previous[0] + (point[0] - previous[0]) * fraction, 0, PAPER_WIDTH);
      const pressure = clamp(previous[2] + (point[2] - previous[2]) * fraction, 0, 1);
      part.points.push([x, edge, pressure]);
      part.closed = true;
      const index = part.index + (down ? 1 : -1);
      const view = this.views[index] || this.extendPaper(part.view);
      part = { view, index, points: [[x, PAPER_HEIGHT - edge, pressure]], painted: -1 };
      pen.parts.push(part);
    }
    part.points.push([clamp(point[0], 0, PAPER_WIDTH),
      clamp(point[1] - part.index * PAPER_HEIGHT, 0, PAPER_HEIGHT), point[2]]);
    pen.previous = point;
  }

  gesturePosition() {
    const [a, b] = this.pointers.values();
    return a && b ? {
      center: midpoint(a.position, b.position), distance: Math.max(1, distance(a.position, b.position)),
    } : null;
  }

  updateGesture() {
    const previous = this.gesture;
    if (!previous) return;
    const next = this.gesturePosition();
    this.gesture = next;
    const [dx, dy] = previous.center.map((value, index) => value - next.center[index]);
    if (next.distance !== previous.distance) {
      this.zoomAt(this.zoom * next.distance / previous.distance, previous.center, next.center);
    } else if (dx || dy) {
      this.scroll(dx, dy);
    }
  }

  move(event) {
    if (this.pan?.id === event.pointerId) {
      const next = this.local(event);
      this.scroll(this.pan.position[0] - next[0], this.pan.position[1] - next[1]);
      this.pan.position = next;
      return;
    }
    const finger = this.pointers.get(event.pointerId);
    if (finger) {
      const previous = finger.position;
      finger.position = this.local(event);
      if (this.gesture) {
        this.schedule();
        return;
      }
      if (this.touchBlocked) return;
      if (!this.drag && !this.active && (this.pencilOnly || this.tool === "select")) {
        const scrolling = finger.scrolling || distance(finger.start, finger.position) > 6;
        if (scrolling) {
          const [x, y] = finger.scrolling ? previous : finger.start;
          finger.scrolling = true;
          this.scroll(x - finger.position[0], y - finger.position[1]);
        }
        return;
      }
    }
    if (this.drag?.id === event.pointerId) {
      event.stopPropagation();
      this.moveItem(event);
    } else if (this.active?.id === event.pointerId) {
      this.samples(event);
    } else if (!this.active && this.tool === "eraser" && event.pointerType !== "touch") {
      const view = this.viewAt(event);
      this.hover = view ? { view, point: this.point(view, event) } : null;
      this.schedule();
    }
  }

  moveItem(event) {
    const { view, item, point, handle } = this.drag;
    const next = this.point(view, event, false);
    const dx = next[0] - point[0];
    const dy = next[1] - point[1];
    if (!this.drag.preview && Math.hypot(dx, dy) * this.scale < 3) return;
    let { x, y, width } = item;
    let height = itemHeight(item);
    if (!handle || handle === "move") {
      x = clamp(x + dx, 0, Math.max(0, PAPER_WIDTH - width));
      y = clamp(y + dy, 0, Math.max(0, PAPER_HEIGHT - height));
    } else if (item.type === "text") {
      const resized = this.resizeText(item, handle, dx, dy);
      ({ width, height } = resized);
    } else {
      const west = handle.endsWith("w");
      const north = handle.startsWith("n");
      const ratio = width / height;
      const maxWidth = Math.min(west ? x + width : PAPER_WIDTH - x,
        (north ? y + height : PAPER_HEIGHT - y) * ratio);
      const change = ((west ? -dx : dx) + (north ? -dy : dy) / ratio) / (1 + 1 / ratio ** 2);
      const resized = clamp(width + change, Math.min(24, maxWidth), maxWidth);
      if (west) x += width - resized;
      if (north) y += height - resized / ratio;
      width = resized;
      height = resized / ratio;
    }
    this.drag.preview = { ...item, x, y, width, height };
    if (item.type === "text") this.drag.preview.fontSize = TEXT_SIZES[item.size];
    this.schedule();
  }

  resizeText(item, handle, dx, dy) {
    const maxHeight = PAPER_HEIGHT - item.y;
    let width = item.width;
    const minimumHeight = width => Math.max(MIN_TEXT_HEIGHT, textLayout({ ...item, width }).height);
    if (handle.includes("e")) {
      width = clamp(item.width + dx, Math.min(MIN_TEXT_WIDTH, PAPER_WIDTH - item.x), PAPER_WIDTH - item.x);
      if (minimumHeight(width) > maxHeight) {
        // The narrowest position that keeps every line inside the available page height.
        let widest = item.width;
        while (widest - width > .5) {
          const middle = (widest + width) / 2;
          if (minimumHeight(middle) <= maxHeight) widest = middle;
          else width = middle;
        }
        width = widest;
      }
    }
    const height = itemHeight(item) + (handle.includes("s") ? dy : 0);
    return { width, height: clamp(height, Math.min(maxHeight, minimumHeight(width)), maxHeight) };
  }

  raw(event) {
    if (this.active?.pen && this.active.id === event.pointerId) this.samples(event);
  }

  samples(event) {
    const events = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [event];
    const raw = event.type === "pointerrawupdate";
    const active = this.active;
    // A pointermove can repeat hardware samples already received as raw updates.
    const rawThrough = raw ? -Infinity : active.rawThrough ?? -Infinity;
    for (const sample of events.length ? events : [event]) {
      if (sample.timeStamp > rawThrough) this.addSample(sample);
    }
    if (raw) active.rawThrough = active.time;
    this.schedule();
  }

  addSample(event, ending = false) {
    const active = this.active;
    if (event.timeStamp < active.time) return;
    active.time = event.timeStamp;
    if (active.pen) {
      this.addPenPoint(active, event, ending);
      return;
    }
    const last = active.points.at(-1);
    const pressure = ending ? last[2] : event.pressure || .5;
    const point = this.point(active.view, event, active.tool === "pen" || active.tool === "select", pressure);
    if ((active.tapItem || active.dismissImage) && distance(active.points[0], point) * this.scale > 4) {
      active.tapItem = null;
      active.dismissImage = false;
    }
    const length = distance(last, point);
    if (length < .18 && (length === 0 || Math.abs(last[2] - pressure) < .025)) return;
    active.points.push(point);
    this.hover = { view: active.view, point };
    if (active.tool === "eraser") this.erase(last, point);
  }

  erase(from, to) {
    const { removed, view } = this.active;
    for (const stroke of view.page.strokes) {
      if (!removed.has(stroke) && erasedBy(stroke, from, to)) {
        removed.add(stroke);
        view.dirty = true;
      }
    }
  }

  up(event, canceled = false) {
    if (this.pan?.id === event.pointerId) {
      this.pan = null;
      this.viewport.classList.remove("panning");
    }
    const finger = this.pointers.get(event.pointerId);
    const blocked = this.touchBlocked;
    if (finger && !canceled) this.updateGesture();
    if (this.pointers.delete(event.pointerId)) {
      if (this.gesture) this.gesture = this.gesturePosition();
      if (!this.pointers.size) this.touchBlocked = false;
    }
    if (this.drag?.id === event.pointerId) {
      event.stopPropagation();
      if (canceled) this.cancel();
      else {
        this.moveItem(event);
        this.finish();
      }
    } else if (this.active?.id === event.pointerId) {
      if (canceled && (this.active.touch || this.active.tool === "lasso")) this.cancel();
      else {
        if (!canceled) this.addSample(event, true);
        this.finish(!canceled, event);
      }
    } else if (!canceled && !blocked && !finger?.scrolling && finger?.tap) {
      const { view, hit } = finger.tap;
      this.callbacks.focus(view.page);
      this.tapItem(view, hit, event);
    }
    if (this.fitPending && !this.interacting) this.schedule();
  }

  clearPenPreviews(pen) {
    if (!pen) return;
    for (const view of pen.previewViews) {
      view.preview.clearRect(0, 0, PAPER_WIDTH, PAPER_HEIGHT);
    }
  }

  cancel() {
    const active = this.active;
    if (active?.removed.size) active.view.dirty = true;
    this.clearPenPreviews(active?.pen);
    this.active = this.drag = this.hover = null;
    if (active && active.tool !== "select") this.callbacks.endInk();
    this.toolOverlay?.canvas.remove();
    this.schedule();
  }

  finish(completed = false, event) {
    if (this.drag) {
      const { view, item, preview } = this.drag;
      this.drag = null;
      if (preview) this.callbacks.moveItem(view.page, item, preview);
      this.schedule();
    }
    const active = this.active;
    if (!active) return;
    this.active = this.hover = null;
    const { view, tool, color, width, points, removed, tapItem, pen } = active;
    if (tapItem && completed) {
      this.tapItem(view, tapItem, event);
    } else if (tool === "pen") {
      if (!active.dismissImage) this.callbacks.penStroke(pen.parts, color, width, completed && !pen.fromOverflow);
    } else {
      if (tool === "lasso" && points.length >= 3) {
        const bounds = [Infinity, Infinity, -Infinity, -Infinity];
        for (const [x, y] of points) {
          bounds[0] = Math.min(bounds[0], x);
          bounds[1] = Math.min(bounds[1], y);
          bounds[2] = Math.max(bounds[2], x);
          bounds[3] = Math.max(bounds[3], y);
        }
        if (bounds[2] - bounds[0] >= 3 && bounds[3] - bounds[1] >= 3) {
          for (const stroke of view.page.strokes) {
            const { trace, bounds: strokeBounds } = traceStroke(stroke);
            if (overlaps(strokeBounds, strokeBounds.slice(2), bounds) && trace.some(point => pointInPolygon(point, points))) {
              removed.add(stroke);
            }
          }
        }
      }
      if (removed.size) this.callbacks.edit(view.page, null, removed);
    }
    this.clearPenPreviews(pen);
    this.toolOverlay?.canvas.remove();
    if (tool !== "select") this.callbacks.endInk();
    this.schedule();
  }

  schedule() {
    if (!this.frame) this.frame = requestAnimationFrame(time => this.render(time));
  }

  unmount(view) {
    view.items.replaceChildren();
    view.imageTags.replaceChildren();
    view.tags = null;
    view.visibleItems = view.coloredItems = view.nodes = null;
    view.background = view.surface.style.backgroundImage = "";
    view.ink.canvas.remove();
    view.ink.canvas.width = view.ink.canvas.height = 1;
    view.previewCanvas.remove();
    view.previewCanvas.width = view.previewCanvas.height = 1;
    view.ink = view.preview = view.previewCanvas = null;
    this.mounted.delete(view);
  }

  imageTag(view, image) {
    const tag = document.createElement("button");
    tag.type = "button";
    tag.className = "image-tag";
    tag.setAttribute("aria-label", "Select image");
    tag.title = "Select image";
    tag.style.setProperty("--image-right", `${image.x + image.width}px`);
    tag.style.setProperty("--image-top", `${image.y}px`);
    tag.append(this.callbacks.imageIcon());
    tag.onpointerdown = event => event.stopPropagation();
    tag.onclick = () => {
      if (this.active || this.drag || this.gesture || !this.finishText()) return;
      this.stopZoom();
      this.select(view.page, image);
      this.viewport.focus({ preventScroll: true });
    };
    return tag;
  }

  renderItems(view) {
    if (view.visibleItems !== view.page.items) {
      view.visibleItems = view.page.items;
      view.nodes = new Map();
      view.tags = new Map();
      view.items.replaceChildren(...view.page.items.map(item => {
        const node = document.createElement(item.type === "image" ? "img" : "div");
        node.className = "page-item";
        if (item.type === "image") {
          node.src = item.src;
          node.alt = "Image attachment";
          node.draggable = false;
          view.tags.set(item.id, this.imageTag(view, item));
        } else {
          node.classList.add("page-text");
          this.renderText(node, item);
        }
        this.positionItem(node, item);
        view.nodes.set(item.id, node);
        return node;
      }));
      view.imageTags.replaceChildren(...view.tags.values());
    }
    if (this.drag?.view === view && this.drag.preview) {
      const node = view.nodes.get(this.drag.item.id);
      if (this.drag.item.type === "text") this.renderText(node, this.drag.preview);
      this.positionItem(node, this.drag.preview);
      view.preview = this.drag.item;
    } else if (view.preview) {
      const item = view.page.items.find(entry => entry.id === view.preview.id);
      if (item) {
        const node = view.nodes.get(item.id);
        if (item.type === "text") this.renderText(node, item);
        this.positionItem(node, item);
      }
      view.preview = null;
    }
    if (view.itemTheme !== this.theme || view.coloredItems !== view.page.items) {
      view.itemTheme = this.theme;
      view.coloredItems = view.page.items;
      for (const item of view.page.items) {
        if (item.type === "text") view.nodes.get(item.id).style.color = inkColor(item.color, this.theme);
      }
    }
  }

  renderText(node, item) {
    const key = JSON.stringify([item.width, item.size, item.text]);
    if (node.dataset.layout === key) return;
    node.dataset.layout = key;
    const { lines, font, lineHeight } = textLayout(item);
    node.style.font = font;
    node.style.lineHeight = `${lineHeight}px`;
    node.style.padding = `${TEXT_PADDING}px`;
    node.replaceChildren(...lines.map(line => {
      const row = document.createElement("div");
      row.style.height = `${lineHeight}px`;
      row.textContent = line;
      return row;
    }));
  }

  positionItem(node, item) {
    node.style.left = `${item.x}px`;
    node.style.top = `${item.y}px`;
    node.style.width = `${item.width}px`;
    node.style.height = `${itemHeight(item)}px`;
  }

  renderSelection() {
    const item = this.editing?.preview || this.drag?.preview || this.selectedItem;
    const view = this.selected?.view;
    const tag = item?.type === "image" ? view?.tags?.get(item.id) : null;
    if (tag !== this.hiddenTag) {
      if (this.hiddenTag) this.hiddenTag.hidden = false;
      if (tag) tag.hidden = true;
      this.hiddenTag = tag;
    }
    if (!item || !view?.ink) {
      this.actions.hidden = true;
      this.selection.remove();
      return;
    }
    if (this.selection.parentNode !== view.surface) view.surface.append(this.selection);
    this.positionItem(this.selection, item);
    const text = item.type === "text";
    if (this.actions.dataset.item !== item.type) {
      this.actions.dataset.item = item.type;
      this.actions.setAttribute("aria-label", text ? "Text box actions" : "Image actions");
      const remove = document.getElementById("delete-item");
      remove.querySelector("span").textContent = text ? "Delete" : "Remove";
      remove.setAttribute("aria-label", text ? "Delete text box" : "Remove image");
    }
    this.selection.classList.toggle("image-selection", !text);
    this.selection.classList.toggle("text-selection", text);
    this.selection.classList.toggle("editing", !!this.editing);
    this.textInput.hidden = !this.editing;
    if (this.editing) {
      const node = view.nodes.get(item.id);
      if (node) node.hidden = true;
      const { font, lineHeight } = textLayout(item);
      this.textInput.style.font = font;
      this.textInput.style.lineHeight = `${lineHeight}px`;
      this.textInput.style.padding = `${TEXT_PADDING}px`;
      this.textInput.style.color = inkColor(item.color, this.theme);
    }
    const box = this.selection.getBoundingClientRect();
    const area = this.viewport.getBoundingClientRect();
    this.actions.hidden = !!this.drag || box.bottom <= area.top || box.top >= area.bottom
      || box.right <= area.left || box.left >= area.right;
    if (this.actions.hidden) return;
    const edit = document.getElementById("edit-text");
    edit.hidden = !text;
    edit.textContent = this.editing ? "Done" : "Edit";
    const fontSizes = document.getElementById("item-font-sizes");
    fontSizes.hidden = !text;
    for (const button of fontSizes.children) {
      button.setAttribute("aria-pressed", String((this.editing?.size ?? item.size) === button.dataset.textSize));
    }
    const width = this.actions.offsetWidth;
    const height = this.actions.offsetHeight;
    const x = clamp(box.left, area.left + 4, area.right - width - 4);
    const above = box.top - height - (this.editing ? 6 : 17);
    const y = !text || above >= area.top ? above : box.bottom + 8;
    this.actions.style.left = `${x}px`;
    this.actions.style.top = `${clamp(y, area.top + 4, area.bottom - height - 4)}px`;
  }

  paintPage(view, excluded) {
    if (!view.ink) {
      view.ink = this.canvasContext(this.createCanvas("committed-ink"));
      view.previewCanvas = this.createCanvas("active-ink");
      view.surface.append(view.ink.canvas, view.previewCanvas);
      this.mounted.add(view);
      view.dirty = true;
      view.coloredItems = null;
    }
    this.renderItems(view);
    if (!view.dirty) return;
    view.dirty = false;
    const background = paperBackground(view.page.template, this.theme, this.fullScreen);
    if (view.background !== background) view.background = view.surface.style.backgroundImage = background;
    view.ink.clearRect(0, 0, PAPER_WIDTH, PAPER_HEIGHT);
    drawInk(view.ink, view.page, this.theme, excluded);
  }

  paintPen(active) {
    const { pen, color, width } = active;
    // The newest point needs a following sample to define its exit midpoint.
    for (let index = pen.paintedParts; index < pen.parts.length; index++) {
      const part = pen.parts[index];
      const { view, points, closed, painted } = part;
      const end = points.length - (closed ? 0 : 1);
      if (painted !== end) {
        if (!view.ink) this.paintPage(view);
        view.preview ??= this.canvasContext(view.previewCanvas);
        pen.previewViews.add(view);
        drawStroke(view.preview, { points, color, width }, this.theme, painted, end);
        part.painted = end;
      }
      if (closed) pen.paintedParts++;
    }
  }

  render(time) {
    if (this.active?.pen) {
      this.frame = 0;
      this.toolOverlay?.canvas.remove();
      if (!this.active.tapItem && !this.active.dismissImage) this.paintPen(this.active);
      return;
    }
    if (this.fitPending && !this.interacting) this.fit();
    this.updateGesture();
    this.frame = 0;
    if (!this.views.length || !this.viewport.clientHeight) return;
    const { scrollTop, clientHeight } = this.viewport;
    const start = Math.max(0, this.indexAt(scrollTop) - 1);
    const end = this.indexAt(scrollTop + clientHeight) + 1;
    const active = this.active;
    const overlayView = active?.tool === "lasso" ? active.view : this.tool === "eraser" ? this.hover?.view : null;
    const visible = new Set(this.views.slice(start, end + 1));
    if (overlayView) visible.add(overlayView);
    if (this.editing) visible.add(this.editing.view);
    for (const view of this.mounted) {
      if (!visible.has(view)) this.unmount(view);
    }
    for (const view of visible) {
      this.paintPage(view, active?.view === view ? active.removed : null);
    }
    this.renderSelection();

    if (!overlayView) {
      this.toolOverlay?.canvas.remove();
      return;
    }
    const ctx = this.toolOverlay ??= this.canvasContext(this.createCanvas("tool-overlay"));
    if (ctx.canvas.parentNode !== overlayView.surface) overlayView.surface.append(ctx.canvas);

    ctx.clearRect(0, 0, PAPER_WIDTH, PAPER_HEIGHT);
    if (active?.tool === "lasso") {
      ctx.save();
      ctx.strokeStyle = this.theme === "dark" ? "#91aaff" : "#4565e5";
      ctx.fillStyle = this.theme === "dark" ? "#7394ff25" : "#4565e517";
      ctx.lineWidth = 1.6 / this.scale;
      ctx.setLineDash([6 / this.scale, 5 / this.scale]);
      ctx.lineDashOffset = -(time / 45 % 11) / this.scale;
      ctx.beginPath();
      ctx.moveTo(active.points[0][0], active.points[0][1]);
      for (const [x, y] of active.points) ctx.lineTo(x, y);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      this.schedule();
    } else if (this.tool === "eraser" && this.hover) {
      ctx.strokeStyle = this.theme === "dark" ? "#c4d2edaa" : "#52678099";
      ctx.fillStyle = this.theme === "dark" ? "#b4c5ef20" : "#596e8e12";
      ctx.lineWidth = 1.2 / this.scale;
      ctx.beginPath();
      ctx.arc(this.hover.point[0], this.hover.point[1], ERASER_RADIUS, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
}

export async function renderPageImage(page, theme = "light", type = "image/png") {
  const canvas = document.createElement("canvas");
  canvas.width = PAPER_WIDTH * 2;
  canvas.height = PAPER_HEIGHT * 2;
  const ctx = canvas.getContext("2d", { alpha: false });
  try {
    ctx.scale(2, 2);
    drawPaper(ctx, page.template, theme);
    await drawItems(ctx, page.items, theme);
    drawInk(ctx, page, theme);
    const image = await new Promise(resolve => canvas.toBlob(resolve, type, .94));
    if (!image) throw new Error("The browser could not render the page.");
    return image;
  } finally {
    canvas.width = canvas.height = 1;
  }
}
