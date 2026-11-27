'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const SIZE = 256, SCALE = 4;
const W = SIZE * SCALE;
const pixels = Buffer.alloc(W * W * 4);
const BG = [11, 18, 32, 255];
const CYAN = [103, 232, 249, 255];
const WHITE = [244, 247, 251, 255];
const AMBER = [245, 158, 11, 255];

function blend(x, y, color) {
  if (x < 0 || y < 0 || x >= W || y >= W) return;
  const offset = (y * W + x) * 4;
  const alpha = color[3] / 255;
  for (let i = 0; i < 3; i++) pixels[offset + i] = Math.round(pixels[offset + i] * (1 - alpha) + color[i] * alpha);
  pixels[offset + 3] = 255;
}
function circle(x, y, cx, cy, radius, color) {
  const dx = (x - cx) / SCALE, dy = (y - cy) / SCALE;
  if (dx * dx + dy * dy <= radius * radius) blend(x, y, color);
}
function segment(x, y, ax, ay, bx, by, width, color) {
  const px = x / SCALE, py = y / SCALE;
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  const rx = px - (ax + t * dx), ry = py - (ay + t * dy);
  if (rx * rx + ry * ry <= (width / 2) ** 2) blend(x, y, color);
}
function roundedRect(x, y, left, top, right, bottom, radius) {
  const cx = Math.max(left + radius, Math.min(x, right - radius));
  const cy = Math.max(top + radius, Math.min(y, bottom - radius));
  return x >= left && x <= right && y >= top && y <= bottom &&
    (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
}

for (let y = 0; y < W; y++) {
  for (let x = 0; x < W; x++) {
    if (!roundedRect(x, y, 24, 24, 232, 232, 44)) continue;
    blend(x, y, BG);
    circle(x, y, 128, 128, 68, CYAN);
    circle(x, y, 128, 128, 49, BG);
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4;
      segment(x, y, 128 + Math.cos(angle) * 24, 128 + Math.sin(angle) * 24,
        128 + Math.cos(angle) * 66, 128 + Math.sin(angle) * 66, 14, CYAN);
    }
    circle(x, y, 128, 128, 25, WHITE);
    circle(x, y, 128, 128, 11, BG);
    circle(x, y, 182, 74, 11, AMBER);
  }
}

const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
for (let y = 0; y < SIZE; y++) {
  const row = y * (SIZE * 4 + 1);
  raw[row] = 0;
  for (let x = 0; x < SIZE; x++) {
    const sums = [0, 0, 0, 0];
    for (let sy = 0; sy < SCALE; sy++) for (let sx = 0; sx < SCALE; sx++) {
      const source = ((y * SCALE + sy) * W + x * SCALE + sx) * 4;
      for (let channel = 0; channel < 4; channel++) sums[channel] += pixels[source + channel];
    }
    for (let channel = 0; channel < 4; channel++) {
      raw[row + 1 + x * 4 + channel] = Math.round(sums[channel] / (SCALE * SCALE));
    }
  }
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const name = Buffer.from(type);
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4); checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
}
const header = Buffer.alloc(13);
header.writeUInt32BE(SIZE, 0); header.writeUInt32BE(SIZE, 4);
header[8] = 8; header[9] = 6;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))
]);
const out = path.join(__dirname, '..', 'build', 'icon.png');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, png);
console.log('ICON_JSON=' + JSON.stringify({ path: 'build/icon.png', size: SIZE, bytes: png.length }));
