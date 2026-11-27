'use strict';
/**
 * 把整个项目打成单个 ZIP（零外部依赖，手写 store 模式 ZIP）。
 * 不含 node_modules（约 250MB）；解压后按说明安装依赖即可运行。
 */
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '项目轮盘-交付包.zip');
const PREFIX = '项目轮盘/';

const FILES = [
  'README.md', '本地项目轮盘-开发方案.md', '封装上传说明.md', '怎么运行.md',
  'package.json', 'package-lock.json', 'main.js', 'preload.js',
  'start.bat', 'start-safe.bat', 'start-lite.bat',
  '项目轮盘-单文件版.html',
  'app/index.html', 'app/tokens.css', 'app/styles.css', 'app/icons.js',
  'app/bridge.js', 'app/wheel.js', 'app/graph.js', 'app/app.js',
  'lib/scanner.js', 'lib/discover.js', 'lib/store.js', 'lib/payload.js', 'lib/icon.js',
  'scripts/gen-icons.js', 'scripts/check-syntax.js', 'scripts/selftest.js',
  'scripts/gate.js', 'scripts/probe-discovery.js',
  'scripts/build-single-file.js', 'scripts/build-package.js', 'scripts/verify-package.js',
  'scripts/build-portable.js',
  'docs/SPEC.md', 'docs/API.md', 'docs/QA-REPORT.md'
];

let TABLE = null;
function crc32(buf) {
  if (!TABLE) {
    TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      TABLE[n] = c >>> 0;
    }
  }
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
const now = new Date();
const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) |
  Math.floor(now.getSeconds() / 2)) & 0xFFFF;
const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) |
  now.getDate()) & 0xFFFF;

const locals = [], centrals = [], names = [], missing = [];
let offset = 0;
for (const rel of FILES) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) { missing.push(rel); continue; }
  const data = fs.readFileSync(full);
  const arcname = rel === '项目轮盘-单文件版.html' ? '单文件预览版.html' : rel;
  const nameBuf = Buffer.from(PREFIX + arcname, 'utf8');
  const crc = crc32(data);
  const lh = Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50, 0);
  lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(0, 8);
  lh.writeUInt16LE(dosTime, 10); lh.writeUInt16LE(dosDate, 12);
  lh.writeUInt32LE(crc, 14);
  lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22);
  lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(0, 28);
  const local = Buffer.concat([lh, nameBuf, data]);
  locals.push(local);

  const ch = Buffer.alloc(46);
  ch.writeUInt32LE(0x02014b50, 0);
  ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
  ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(0, 10);
  ch.writeUInt16LE(dosTime, 12); ch.writeUInt16LE(dosDate, 14);
  ch.writeUInt32LE(crc, 16);
  ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24);
  ch.writeUInt16LE(nameBuf.length, 28);
  ch.writeUInt32LE(offset, 42);
  centrals.push(Buffer.concat([ch, nameBuf]));
  names.push(PREFIX + arcname);
  offset += local.length;
}

const cd = Buffer.concat(centrals);
const eocd = Buffer.alloc(22);
eocd.writeUInt32LE(0x06054b50, 0);
eocd.writeUInt16LE(names.length, 8); eocd.writeUInt16LE(names.length, 10);
eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
fs.writeFileSync(OUT, Buffer.concat([...locals, cd, eocd]));

// 生成后立即读回，逐个校验中央目录与本地头签名、CRC
const buf = fs.readFileSync(OUT);
let eocdAt = -1;
for (let i = buf.length - 22; i >= 0; i--) {
  if (buf.readUInt32LE(i) === 0x06054b50) { eocdAt = i; break; }
}
const count = eocdAt >= 0 ? buf.readUInt16LE(eocdAt + 10) : 0;
let cdAt = eocdAt >= 0 ? buf.readUInt32LE(eocdAt + 16) : -1;
let verified = eocdAt >= 0 && count === names.length;
for (let i = 0; i < count && verified; i++) {
  if (buf.readUInt32LE(cdAt) !== 0x02014b50) { verified = false; break; }
  const crc = buf.readUInt32LE(cdAt + 16);
  const size = buf.readUInt32LE(cdAt + 24);
  const fnLen = buf.readUInt16LE(cdAt + 28);
  const localAt = buf.readUInt32LE(cdAt + 42);
  if (buf.readUInt32LE(localAt) !== 0x04034b50) { verified = false; break; }
  const dataAt = localAt + 30 + buf.readUInt16LE(localAt + 26) + buf.readUInt16LE(localAt + 28);
  if (crc32(buf.subarray(dataAt, dataAt + size)) !== crc) { verified = false; break; }
  buf.toString('utf8', cdAt + 46, cdAt + 46 + fnLen);
  cdAt += 46 + fnLen + buf.readUInt16LE(cdAt + 30) + buf.readUInt16LE(cdAt + 32);
}

console.log('PACKAGE_JSON=' + JSON.stringify({
  out: path.basename(OUT), entries: names.length, bytes: buf.length,
  missing, verified, excludes: ['node_modules', '.workbuddy', 'zip 自身']
}));
if (!verified || missing.length) process.exitCode = 1;
