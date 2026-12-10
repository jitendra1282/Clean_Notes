export const PAPER_WIDTH = 800;
export const PAPER_HEIGHT = 1132;
const MM_TO_PX = 96 / 25.4;
const ERASER_RADIUS = 11;
const TRACE_CACHE = new WeakMap();
const PAPER_COLORS = { light: "#FAF9F6", dark: "#16181D", print: "#ffffff" };

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const midpoint = (a, b) => a.map((value, index) => (value + b[index]) / 2);
const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

function inkColor(color, theme) {
  if (color === "ink" || (theme === "dark" && color.toLowerCase() === "#000000")) {
    return theme === "dark" ? "#ffffff" : "#181e2b";
  }
  return color;
}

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

function drawSegment(ctx, a, b, width) {
  const length = distance(a, b);
  if (length) {
    const nx = (a[1] - b[1]) / length;
    const ny = (b[0] - a[0]) / length;
    const r1 = radius(width, a[2]);
    const r2 = radius(width, b[2]);
    ctx.moveTo(a[0] + nx * r1, a[1] + ny * r1);
    ctx.lineTo(a[0] - nx * r1, a[1] - ny * r1);
    ctx.lineTo(b[0] - nx * r2, b[1] - ny * r2);
    ctx.lineTo(b[0] + nx * r2, b[1] + ny * r2);
    ctx.closePath();
  }
  dot(ctx, b, width);
}

function drawStroke(ctx, stroke, theme) {
  const { trace } = traceStroke(stroke);
  ctx.fillStyle = inkColor(stroke.color, theme);
  ctx.beginPath();
  dot(ctx, trace[0], stroke.width);
  for (let index = 1; index < trace.length; index++) drawSegment(ctx, trace[index - 1], trace[index], stroke.width);
  ctx.fill();
}

function drawPaper(ctx, template, theme) {
  ctx.fillStyle = PAPER_COLORS[theme];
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

function drawPage(ctx, page, theme, excluded = new Set()) {
  drawPaper(ctx, page.template, theme);
  for (const stroke of page.strokes) {
    if (!excluded.has(stroke)) drawStroke(ctx, stroke, theme);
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
    this.paper = viewport.querySelector(".paper");
    this.ink = this.paper.querySelector("#ink").getContext("2d", { alpha: false });
    this.overlay = this.paper.querySelector("#overlay").getContext("2d");
    this.callbacks = callbacks;
    this.theme = "light";
    this.zoom = 1;
    this.baseScale = 1;
    this.x = 0;
    this.y = 12;
    this.pointers = new Map();
    this.tool = "pen";
    this.frame = 0;
    this.needsInk = true;
    this.resolution = Math.min(2, window.devicePixelRatio || 1);
    for (const ctx of [this.ink, this.overlay]) {
      ctx.canvas.width = Math.round(PAPER_WIDTH * this.resolution);
      ctx.canvas.height = Math.round(PAPER_HEIGHT * this.resolution);
      ctx.setTransform(this.resolution, 0, 0, this.resolution, 0, 0);
    }
    new ResizeObserver(() => this.fit()).observe(viewport);

    viewport.addEventListener("pointerdown", event => this.down(event));
    viewport.addEventListener("pointermove", event => this.move(event));
    viewport.addEventListener("pointerrawupdate", event => this.raw(event));
    viewport.addEventListener("pointerup", event => this.up(event));
    viewport.addEventListener("pointercancel", event => this.up(event, true));
    viewport.addEventListener("lostpointercapture", event => this.up(event, true));
    viewport.addEventListener("pointerleave", () => {
      this.hover = null;
      this.schedule();
    });
    viewport.addEventListener("contextmenu", event => event.preventDefault());
    for (const type of ["gesturestart", "gesturechange", "gestureend"]) {
      viewport.addEventListener(type, event => event.preventDefault(), { passive: false });
    }
    viewport.addEventListener("wheel", event => this.wheel(event), { passive: false });
  }

  get scale() {
    return this.baseScale * this.zoom;
  }

  showPage(page, reset = true) {
    this.page = page;
    this.hover = null;
    if (reset) this.reset();
    this.schedule(true);
  }

  updatePage(page, appendedStroke) {
    this.page = page;
    if (appendedStroke && !this.needsInk) drawStroke(this.ink, appendedStroke, this.theme);
    else this.schedule(true);
  }

  setTool(tool, color, width, pencilOnly) {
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
    this.schedule(true);
  }

  fit() {
    const width = this.viewport.clientWidth;
    if (!width) return;
    const oldCenter = this.viewWidth ? (this.viewWidth / 2 - this.x) / this.scale : PAPER_WIDTH / 2;
    const top = (12 - this.y) / this.scale;
    this.baseScale = clamp((width - (width > 700 ? 112 : 32)) / PAPER_WIDTH, .05, 1);
    this.x = width / 2 - oldCenter * this.scale;
    this.y = 12 - top * this.scale;
    this.viewWidth = width;
    this.applyTransform();
  }

  reset() {
    this.zoom = 1;
    this.viewWidth = undefined;
    this.y = 12;
    this.fit();
    this.callbacks.zoom(this.zoom);
  }

  applyTransform() {
    const width = this.viewport.clientWidth;
    const height = this.viewport.clientHeight;
    if (!width || !height) return;
    const scaledWidth = PAPER_WIDTH * this.scale;
    const scaledHeight = PAPER_HEIGHT * this.scale;
    const sideSpace = Math.max(16, (width - scaledWidth) / 2);
    this.x = clamp(this.x, width - scaledWidth - sideSpace, sideSpace);
    const topSpace = Math.max(12, (height - scaledHeight) / 2);
    this.y = clamp(this.y, height - scaledHeight - topSpace, topSpace);
    this.paper.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.scale})`;
  }

  zoomAt(nextZoom, from, to = from) {
    const scale = this.scale;
    this.zoom = clamp(nextZoom, .5, 3);
    this.x = to[0] - (from[0] - this.x) * this.scale / scale;
    this.y = to[1] - (from[1] - this.y) * this.scale / scale;
    this.applyTransform();
    this.callbacks.zoom(this.zoom);
  }

  wheel(event) {
    event.preventDefault();
    if (!this.page || this.active) return;
    const multiplier = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.viewport.clientHeight : 1;
    if (event.ctrlKey || event.metaKey) {
      this.zoomAt(this.zoom * Math.exp(-event.deltaY * multiplier * .006), this.local(event));
    } else {
      this.x -= event.deltaX * multiplier;
      this.y -= event.deltaY * multiplier;
      this.applyTransform();
    }
    this.hover = null;
    this.schedule();
  }

  local(event) {
    const box = this.viewport.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  }

  point(event, restrict = true, pressure = event.pressure) {
    const [x, y] = this.local(event);
    const px = (x - this.x) / this.scale;
    const py = (y - this.y) / this.scale;
    return restrict
      ? [clamp(px, 0, PAPER_WIDTH), clamp(py, 0, PAPER_HEIGHT), clamp(pressure, 0, 1)]
      : [px, py, clamp(pressure, 0, 1)];
  }

  inPaper(point) {
    return point[0] >= 0 && point[0] <= PAPER_WIDTH && point[1] >= 0 && point[1] <= PAPER_HEIGHT;
  }

  down(event) {
    if (!this.page || (event.pointerType !== "touch" && event.button !== 0 && event.button !== 1)) return;
    const touch = event.pointerType === "touch";
    if (touch) {
      this.pointers.set(event.pointerId, this.local(event));
      this.viewport.setPointerCapture(event.pointerId);
      if (this.active && !this.active.touch) return;
      if (this.pointers.size >= 2) {
        this.cancel();
        this.touchBlocked = true;
        this.gesture = this.gesturePosition();
        return;
      }
      if (this.pencilOnly || this.touchBlocked) return;
    } else {
      if (this.active && !this.active.touch) return;
      this.cancel();
      this.gesture = null;
      this.touchBlocked = this.pointers.size > 0;
    }

    if (event.button === 1 || (this.space && event.pointerType === "mouse")) {
      event.preventDefault();
      this.viewport.setPointerCapture(event.pointerId);
      this.pan = { id: event.pointerId, position: this.local(event) };
      this.viewport.classList.add("panning");
      return;
    }
    const point = this.point(event, false, event.pressure || .5);
    if (!this.inPaper(point)) return;
    event.preventDefault();
    this.viewport.setPointerCapture(event.pointerId);
    this.active = {
      id: event.pointerId, touch, tool: this.tool, color: this.color, width: this.width,
      points: [point], removed: new Set(), painted: 0, time: event.timeStamp,
    };
    this.hover = point;
    if (this.tool === "eraser") this.erase(point, point);
    this.schedule();
  }

  gesturePosition() {
    const [a, b] = this.pointers.values();
    return a && b ? { center: midpoint(a, b), distance: Math.max(1, distance(a, b)) } : null;
  }

  move(event) {
    if (this.pan?.id === event.pointerId) {
      const next = this.local(event);
      this.x += next[0] - this.pan.position[0];
      this.y += next[1] - this.pan.position[1];
      this.pan.position = next;
      this.applyTransform();
      return;
    }
    if (this.pointers.has(event.pointerId)) {
      this.pointers.set(event.pointerId, this.local(event));
      if (this.gesture) {
        const next = this.gesturePosition();
        if (next) this.zoomAt(this.zoom * next.distance / this.gesture.distance, this.gesture.center, next.center);
        this.gesture = next;
        return;
      }
    }
    if (this.active?.id === event.pointerId) {
      this.samples(event);
    } else if (!this.active && this.tool === "eraser" && event.pointerType !== "touch") {
      const point = this.point(event, false);
      this.hover = this.inPaper(point) ? point : null;
      this.schedule();
    }
  }

  raw(event) {
    if (event.pointerType !== "touch" && this.active?.id === event.pointerId) this.samples(event);
  }

  samples(event) {
    const events = event.getCoalescedEvents?.();
    for (const sample of events?.length ? events : [event]) this.addSample(sample);
    if (events?.length) this.addSample(event);
    this.schedule();
  }

  addSample(event, ending = false) {
    const active = this.active;
    if (event.timeStamp < active.time) return;
    active.time = event.timeStamp;
    const last = active.points.at(-1);
    const pressure = ending ? last[2] : event.pressure || .5;
    const point = this.point(event, active.tool === "pen", pressure);
    const length = distance(last, point);
    if (length < .18 && (length === 0 || Math.abs(last[2] - pressure) < .025)) return;
    active.points.push(point);
    this.hover = point;
    if (active.tool === "eraser") this.erase(last, point);
  }

  erase(from, to) {
    const { removed } = this.active;
    for (const stroke of this.page.strokes) {
      if (!removed.has(stroke) && erasedBy(stroke, from, to)) {
        removed.add(stroke);
        this.needsInk = true;
      }
    }
  }

  up(event, canceled = false) {
    if (this.pan?.id === event.pointerId) {
      this.pan = null;
      this.viewport.classList.remove("panning");
    }
    if (this.pointers.delete(event.pointerId)) {
      if (this.gesture) this.gesture = this.gesturePosition();
      if (!this.pointers.size) this.touchBlocked = false;
    }
    if (this.active?.id !== event.pointerId) return;
    if (canceled && (this.active.touch || this.active.tool === "lasso")) {
      this.cancel();
      return;
    }
    if (!canceled) this.addSample(event, true);
    this.finish();
  }

  cancel() {
    this.active = null;
    this.hover = null;
    this.overlay.clearRect(0, 0, PAPER_WIDTH, PAPER_HEIGHT);
    this.schedule(true);
  }

  finish() {
    const active = this.active;
    if (!active) return;
    this.active = null;
    this.hover = null;
    this.overlay.clearRect(0, 0, PAPER_WIDTH, PAPER_HEIGHT);
    const { tool, color, width, points, removed } = active;
    if (tool === "pen") {
      this.callbacks.edit({ color, width, points }, removed);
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
          for (const stroke of this.page.strokes) {
            const { trace, bounds: strokeBounds } = traceStroke(stroke);
            if (overlaps(strokeBounds, strokeBounds.slice(2), bounds) && trace.some(point => pointInPolygon(point, points))) {
              removed.add(stroke);
            }
          }
        }
      }
      if (removed.size) this.callbacks.edit(null, removed);
    }
    this.schedule();
  }

  schedule(redraw = false) {
    this.needsInk ||= redraw;
    if (!this.frame) this.frame = requestAnimationFrame(time => this.render(time));
  }

  render(time) {
    this.frame = 0;
    if (!this.page) return;
    const active = this.active;
    if (this.needsInk) {
      this.needsInk = false;
      drawPage(this.ink, this.page, this.theme, active?.tool === "eraser" ? active.removed : undefined);
    }
    const ctx = this.overlay;
    if (active?.tool === "pen") {
      const { points, color, width } = active;
      ctx.fillStyle = inkColor(color, this.theme);
      ctx.beginPath();
      if (!active.tail) {
        ctx.clearRect(0, 0, PAPER_WIDTH, PAPER_HEIGHT);
        active.tail = points[0];
        dot(ctx, active.tail, width);
      }
      for (; active.painted < points.length - 1; active.painted++) {
        const next = midpoint(points[active.painted], points[active.painted + 1]);
        appendCurve(active.tail, points[active.painted], next, point => {
          drawSegment(ctx, active.tail, point, width);
          active.tail = point;
        });
      }
      ctx.fill();
      return;
    }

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
      ctx.arc(this.hover[0], this.hover[1], ERASER_RADIUS, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
}

export async function renderPageImage(page, theme = "light") {
  const canvas = document.createElement("canvas");
  canvas.width = PAPER_WIDTH * 2;
  canvas.height = PAPER_HEIGHT * 2;
  const ctx = canvas.getContext("2d", { alpha: false });
  ctx.scale(2, 2);
  drawPage(ctx, page, theme);
  const image = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  canvas.width = canvas.height = 1;
  if (!image) throw new Error("The browser could not render the page.");
  return image;
}
