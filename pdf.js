import { PAPER_WIDTH, PAPER_HEIGHT } from "./attachments.js";
import { renderPageImage } from "./canvas.js";

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;

export async function createNotePDF(pages) {
  const parts = [];
  const offsets = [0];
  let length = 0;
  function append(part) {
    parts.push(part);
    length += typeof part === "string" ? part.length : part.size;
  }
  function object(header, stream) {
    const id = offsets.length;
    offsets.push(length);
    append(`${id} 0 obj\n${header}`);
    if (stream) {
      append("\nstream\n");
      append(stream);
      append("\nendstream");
    }
    append("\nendobj\n");
  }

  // Every string in the PDF syntax is ASCII, so its length is also its byte count.
  append("%PDF-1.4\n");
  object("<< /Type /Catalog /Pages 2 0 R >>");
  const children = pages.map((_, index) => `${3 + 3 * index} 0 R`);
  object(`<< /Type /Pages /Count ${pages.length} /Kids [${children.join(" ")}] >>`);
  for (const [index, page] of pages.entries()) {
    const id = 3 + 3 * index;
    const image = await renderPageImage(page, "print", "image/jpeg");
    const commands = `q\n${PAGE_WIDTH} 0 0 ${PAGE_HEIGHT} 0 0 cm\n/PageImage Do\nQ\n`;
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}]
      /Resources << /XObject << /PageImage ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`);
    object(`<< /Type /XObject /Subtype /Image /Width ${PAPER_WIDTH * 2} /Height ${PAPER_HEIGHT * 2}
      /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.size} >>`, image);
    object(`<< /Length ${commands.length} >>`, commands);
  }
  const xref = length;
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) append(`${String(offset).padStart(10, "0")} 00000 n \n`);
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}
