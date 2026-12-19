const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function stripImageMetadata(contentType: string, input: Buffer): Buffer {
  if (contentType === "image/jpeg") return stripJpegMetadata(input);
  if (contentType === "image/png") return stripPngMetadata(input);
  if (contentType === "image/webp") return stripWebpMetadata(input);
  throw new Error("Unsupported image type");
}

function stripJpegMetadata(input: Buffer): Buffer {
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) throw new Error("Invalid JPEG");
  const chunks: Buffer[] = [input.subarray(0, 2)];
  let offset = 2;
  while (offset < input.length) {
    const start = offset;
    if (input[offset] !== 0xff) throw new Error("Invalid JPEG segment");
    while (input[offset] === 0xff) offset++;
    if (offset >= input.length) throw new Error("Truncated JPEG marker");
    const marker = input[offset++]!;
    if (marker === 0xd9) {
      chunks.push(input.subarray(start, offset));
      return Buffer.concat(chunks);
    }
    if (marker === 0xda) {
      chunks.push(input.subarray(start));
      return Buffer.concat(chunks);
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      chunks.push(input.subarray(start, offset));
      continue;
    }
    if (offset + 2 > input.length) throw new Error("Truncated JPEG segment");
    const length = input.readUInt16BE(offset);
    if (length < 2 || offset + length > input.length) throw new Error("Invalid JPEG segment length");
    const end = offset + length;
    if (marker !== 0xe1 && marker !== 0xed && marker !== 0xfe) chunks.push(input.subarray(start, end));
    offset = end;
  }
  throw new Error("JPEG has no image data");
}

function stripPngMetadata(input: Buffer): Buffer {
  if (input.length < PNG_SIGNATURE.length || !input.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error("Invalid PNG");
  const chunks: Buffer[] = [input.subarray(0, 8)];
  let offset = 8;
  let hasEnd = false;
  while (offset + 12 <= input.length) {
    const length = input.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > input.length) throw new Error("Invalid PNG chunk length");
    const type = input.toString("ascii", offset + 4, offset + 8);
    if (!["eXIf", "iTXt", "tEXt", "zTXt"].includes(type)) chunks.push(input.subarray(offset, end));
    offset = end;
    if (type === "IEND") {
      hasEnd = true;
      break;
    }
  }
  if (!hasEnd || offset !== input.length) throw new Error("PNG is incomplete");
  return Buffer.concat(chunks);
}

function stripWebpMetadata(input: Buffer): Buffer {
  if (input.length < 12 || input.toString("ascii", 0, 4) !== "RIFF" || input.toString("ascii", 8, 12) !== "WEBP") {
    throw new Error("Invalid WebP");
  }
  const chunks: Buffer[] = [];
  let offset = 12;
  let hasImageData = false;
  while (offset + 8 <= input.length) {
    const start = offset;
    const type = input.toString("ascii", offset, offset + 4);
    const length = input.readUInt32LE(offset + 4);
    const paddedLength = length + (length % 2);
    const end = offset + 8 + paddedLength;
    if (end > input.length) throw new Error("Invalid WebP chunk length");
    const chunk = Buffer.from(input.subarray(start, end));
    if (type === "VP8X" && length >= 1) chunk[8] = chunk[8]! & ~0x0c;
    if (type !== "EXIF" && type !== "XMP ") chunks.push(chunk);
    if (type === "VP8 " || type === "VP8L" || type === "ANMF") hasImageData = true;
    offset = end;
  }
  if (offset !== input.length || !hasImageData) throw new Error("WebP is incomplete");
  const body = Buffer.concat(chunks);
  const header = Buffer.from(input.subarray(0, 12));
  header.writeUInt32LE(4 + body.length, 4);
  return Buffer.concat([header, body]);
}
