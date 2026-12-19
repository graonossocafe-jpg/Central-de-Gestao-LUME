import assert from "node:assert/strict";
import { test } from "node:test";
import { stripImageMetadata } from "../lib/lume-image-metadata";

test("remove EXIF e texto de localização JPEG antes do modelo", () => {
  const exif = Buffer.from("GPSLatitude=fictional");
  const segment = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.from([(exif.length + 2) >> 8, (exif.length + 2) & 0xff]), exif]);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), segment, Buffer.from([0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9])]);
  const clean = stripImageMetadata("image/jpeg", jpeg);
  assert.equal(clean.includes(exif), false);
  assert.equal(clean[0], 0xff);
  assert.equal(clean[1], 0xd8);
});

test("remove blocos de metadados PNG e preserva os demais chunks", () => {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunk = (type: string, data: Buffer) => {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(data.length, 0);
    header.write(type, 4, "ascii");
    return Buffer.concat([header, data, Buffer.alloc(4)]);
  };
  const png = Buffer.concat([signature, chunk("IHDR", Buffer.from("header")), chunk("eXIf", Buffer.from("GPS location")), chunk("IDAT", Buffer.from("pixels")), chunk("IEND", Buffer.alloc(0))]);
  const clean = stripImageMetadata("image/png", png);
  assert.equal(clean.includes(Buffer.from("GPS location")), false);
  assert.equal(clean.includes(Buffer.from("pixels")), true);
  assert.equal(clean.includes(Buffer.from("eXIf")), false);
});

test("remove EXIF e XMP WebP e atualiza flags e tamanho RIFF", () => {
  const chunk = (type: string, data: Buffer) => {
    const header = Buffer.alloc(8);
    header.write(type, 0, "ascii");
    header.writeUInt32LE(data.length, 4);
    return Buffer.concat([header, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  };
  const vp8x = Buffer.from([0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const body = Buffer.concat([Buffer.from("WEBP"), chunk("VP8X", vp8x), chunk("EXIF", Buffer.from("GPS")), chunk("VP8 ", Buffer.from("image"))]);
  const header = Buffer.alloc(8);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(body.length, 4);
  const clean = stripImageMetadata("image/webp", Buffer.concat([header, body]));
  assert.equal(clean.includes(Buffer.from("GPS")), false);
  assert.equal(clean.includes(Buffer.from("EXIF")), false);
  assert.equal(clean[20]! & 0x0c, 0);
  assert.equal(clean.readUInt32LE(4), clean.length - 8);
});

test("formats não suportados e chunks incompletos são rejeitados", () => {
  assert.throws(() => stripImageMetadata("image/gif", Buffer.from("GIF89a")));
  assert.throws(() => stripImageMetadata("image/png", Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0])));
});
