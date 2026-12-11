export const PAPER_WIDTH = 800;
export const PAPER_HEIGHT = 1132;
export const TEXT_SIZES = { small: 18, medium: 24, large: 32 };
export const TEXT_PADDING = 10;
export const MIN_TEXT_WIDTH = 100;
export const MIN_TEXT_HEIGHT = 44;
export const TEXT_FAMILY = "system-ui, sans-serif";
const MAX_IMAGE_EDGE = 1800;
const MAX_IMAGE_BYTES = 1024 * 1024;
const textLayouts = new WeakMap();
let measure;

export function inkColor(color, theme) {
  if (color === "ink" || (theme === "dark" && color.toLowerCase() === "#000000")) {
    return theme === "dark" ? "#ffffff" : "#181e2b";
  }
  return color;
}

export function textLayout(item) {
  if (textLayouts.has(item)) return textLayouts.get(item);
  measure ||= document.createElement("canvas").getContext("2d");
  const size = item.fontSize ?? TEXT_SIZES[item.size];
  const font = `${size}px ${TEXT_FAMILY}`;
  const lineHeight = Math.ceil(size * 1.32);
  const width = item.width - 2 * TEXT_PADDING;
  measure.font = font;
  const fits = text => measure.measureText(text).width <= width;
  const lines = [];
  for (const paragraph of item.text.replace(/\t/g, "    ").split(/\r\n?|\n/)) {
    let line = "";
    for (const part of paragraph.match(/\s+|\S+/gu) || []) {
      if (fits(line + part)) {
        line += part;
        continue;
      }
      if (line) {
        lines.push(line.trimEnd());
        if (!part.trim()) {
          line = "";
          continue;
        }
      }
      line = "";
      if (fits(part)) {
        line = part;
        continue;
      }
      for (const character of part) {
        if (line && !fits(line + character)) {
          lines.push(line);
          line = "";
        }
        line += character;
      }
    }
    lines.push(line);
  }
  const layout = { lines, font, lineHeight, height: lines.length * lineHeight + 2 * TEXT_PADDING };
  textLayouts.set(item, layout);
  return layout;
}

export function itemHeight(item) {
  if (item.type === "image") return item.height;
  return item.height ?? Math.max(MIN_TEXT_HEIGHT, textLayout(item).height);
}

export function fitTextBox(item) {
  let sized = { ...item, fontSize: TEXT_SIZES[item.size] };
  let height = Math.max(item.height ?? MIN_TEXT_HEIGHT, textLayout(sized).height);
  if (height > PAPER_HEIGHT && sized.width < PAPER_WIDTH) {
    sized = { ...sized, width: PAPER_WIDTH };
    height = Math.max(item.height ?? MIN_TEXT_HEIGHT, textLayout(sized).height);
  }
  if (height > PAPER_HEIGHT) return null;
  return {
    ...sized, height,
    x: Math.min(sized.x ?? 0, PAPER_WIDTH - sized.width),
    y: Math.min(sized.y ?? 0, PAPER_HEIGHT - height),
  };
}

export async function loadImage(src) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

function toBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error("The browser could not encode the image."));
    }, type, quality);
  });
}

function dataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function compressImage(file) {
  const url = URL.createObjectURL(file);
  const canvas = document.createElement("canvas");
  try {
    const image = await loadImage(url);
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height) throw new Error("The image is empty.");
    const ctx = canvas.getContext("2d");
    let scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(width, height));
    while (true) {
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const png = await toBlob(canvas, "image/png");
      if (png.size <= MAX_IMAGE_BYTES) return { src: await dataURL(png), ratio: width / height };
      // Keep transparency in line art and screenshots, including at the compression limit.
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let transparent = false;
      for (let index = 3; index < pixels.length; index += 4) {
        if (pixels[index] === 255) continue;
        transparent = true;
        break;
      }
      if (!transparent) {
        const jpeg = await toBlob(canvas, "image/jpeg", .85);
        if (jpeg.size <= MAX_IMAGE_BYTES) return { src: await dataURL(jpeg), ratio: width / height };
      }
      scale *= .72;
    }
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 1;
  }
}

export async function clipboardImage(item) {
  if (item.src.startsWith("data:image/png;")) return (await fetch(item.src)).blob();
  const image = await loadImage(item.src);
  const canvas = document.createElement("canvas");
  try {
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext("2d").drawImage(image, 0, 0);
    return await toBlob(canvas, "image/png");
  } finally {
    canvas.width = canvas.height = 1;
  }
}

export async function drawItems(ctx, items, theme) {
  for (const item of items || []) {
    if (item.type === "image") {
      const image = await loadImage(item.src);
      ctx.drawImage(image, item.x, item.y, item.width, item.height);
    } else {
      const { lines, font, lineHeight } = textLayout(item);
      ctx.save();
      ctx.beginPath();
      ctx.rect(item.x, item.y, item.width, itemHeight(item));
      ctx.clip();
      ctx.font = font;
      ctx.fillStyle = inkColor(item.color, theme);
      ctx.textBaseline = "middle";
      for (const [index, line] of lines.entries()) {
        ctx.fillText(line, item.x + TEXT_PADDING, item.y + TEXT_PADDING + (index + .5) * lineHeight);
      }
      ctx.restore();
    }
  }
}
