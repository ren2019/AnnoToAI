export type ZipEntry = { name: string; bytes: Uint8Array };

const utf8FilenameFlag = 0x800;
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});

export function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

export function storeZip(entries: ZipEntry[]) {
  const encoder = new TextEncoder();
  const files = entries.map(({ name, bytes }) => ({ name: encoder.encode(name), bytes, crc: crc32(bytes) }));
  const localSize = files.reduce((sum, file) => sum + 30 + file.name.length + file.bytes.length, 0);
  const directorySize = files.reduce((sum, file) => sum + 46 + file.name.length, 0);
  const output = new Uint8Array(localSize + directorySize + 22);
  const view = new DataView(output.buffer);
  let local = 0;
  let central = localSize;
  for (const { name, bytes, crc } of files) {
    view.setUint32(local, 0x04034b50, true);
    view.setUint16(local + 4, 20, true);
    view.setUint16(local + 6, utf8FilenameFlag, true);
    view.setUint16(local + 12, 33, true); // 1980-01-01, minimum DOS date.
    view.setUint32(local + 14, crc, true);
    view.setUint32(local + 18, bytes.length, true);
    view.setUint32(local + 22, bytes.length, true);
    view.setUint16(local + 26, name.length, true);
    output.set(name, local + 30);
    output.set(bytes, local + 30 + name.length);

    view.setUint32(central, 0x02014b50, true);
    view.setUint16(central + 4, 20, true);
    view.setUint16(central + 6, 20, true);
    view.setUint16(central + 8, utf8FilenameFlag, true);
    view.setUint16(central + 14, 33, true);
    view.setUint32(central + 16, crc, true);
    view.setUint32(central + 20, bytes.length, true);
    view.setUint32(central + 24, bytes.length, true);
    view.setUint16(central + 28, name.length, true);
    view.setUint32(central + 42, local, true);
    output.set(name, central + 46);

    local += 30 + name.length + bytes.length;
    central += 46 + name.length;
  }
  view.setUint32(central, 0x06054b50, true);
  view.setUint16(central + 8, files.length, true);
  view.setUint16(central + 10, files.length, true);
  view.setUint32(central + 12, directorySize, true);
  view.setUint32(central + 16, localSize, true);
  return output;
}
