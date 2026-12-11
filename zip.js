const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value;
});
const ZIP32_LIMIT = 0xffffffff;
const CRC_CHUNK_SIZE = 1024 * 1024;

async function crc32(blob) {
  let crc = 0xffffffff;
  for (let offset = 0; offset < blob.size; offset += CRC_CHUNK_SIZE) {
    const bytes = new Uint8Array(await blob.slice(offset, offset + CRC_CHUNK_SIZE).arrayBuffer());
    for (const byte of bytes) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 255];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export async function zipFiles(files) {
  const tooLarge = () => new Error("This ZIP export is too large. Export smaller groups of files.");
  if (files.length >= 0xffff) throw tooLarge();

  const encoder = new TextEncoder();
  const entries = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;
  for (const { name, data } of files) {
    const filename = encoder.encode(name);
    const size = data?.size ?? 0;
    const nextOffset = offset + 30 + filename.length + size;
    directorySize += 46 + filename.length;
    if (filename.length > 0xffff || nextOffset + directorySize + 22 >= ZIP32_LIMIT) throw tooLarge();
    const crc = data ? await crc32(data) : 0;

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 filenames
    local.setUint16(12, 0x21, true); // January 1, 1980
    local.setUint32(14, crc, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, filename.length, true);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4, 26), 6);
    if (name.endsWith("/")) central.setUint32(38, 0x10, true);
    central.setUint32(42, offset, true);

    entries.push(local.buffer, filename);
    if (data) entries.push(data);
    directory.push(central.buffer, filename);
    offset = nextOffset;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...entries, ...directory, end.buffer], { type: "application/zip" });
}
