// Width and height of a PNG, GIF, WebP or JPEG, read from the file's header.
// Returns null for anything it doesn't recognise.
const fs = require("fs");

const cache = new Map();

function parse(b) {
  if (b.length < 30) return null;
  if (b.readUInt32BE(0) === 0x89504e47) {
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.toString("latin1", 0, 3) === "GIF") {
    return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  }
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
    const kind = b.toString("latin1", 12, 16);
    if (kind === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (kind === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (kind === "VP8L") {
      const bits = b.readUInt32LE(21);
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
    }
    return null;
  }
  if (b.readUInt16BE(0) !== 0xffd8) return null;

  let turned = false; // phone photos can be stored sideways with a rotate flag
  for (let at = 2; at + 9 < b.length;) {
    if (b[at] !== 0xff) { at += 1; continue; }
    const marker = b[at + 1];
    if (marker === 0xff) { at += 1; continue; }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { at += 2; continue; }
    const length = b.readUInt16BE(at + 2);
    if (marker === 0xe1 && b.toString("latin1", at + 4, at + 8) === "Exif") {
      const tiff = at + 10;
      const little = b.toString("latin1", tiff, tiff + 2) === "II";
      const u16 = (o) => (little ? b.readUInt16LE(o) : b.readUInt16BE(o));
      const ifd = tiff + (little ? b.readUInt32LE(tiff + 4) : b.readUInt32BE(tiff + 4));
      for (let i = 0, n = u16(ifd); i < n; i += 1) {
        const entry = ifd + 2 + i * 12;
        if (u16(entry) === 0x0112) turned = u16(entry + 8) > 4;
      }
    }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const height = b.readUInt16BE(at + 5);
      const width = b.readUInt16BE(at + 7);
      return turned ? { width: height, height: width } : { width, height };
    }
    at += 2 + length;
  }
  return null;
}

module.exports = function imageSize(file) {
  let stamp;
  try {
    stamp = fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
  const known = cache.get(file);
  if (known && known.stamp === stamp) return known.size;
  let size = null;
  try {
    size = parse(fs.readFileSync(file));
    if (size && !(size.width > 0 && size.height > 0)) size = null;
  } catch {
    size = null; // damaged header: leave the image as it is
  }
  cache.set(file, { stamp, size });
  return size;
};
