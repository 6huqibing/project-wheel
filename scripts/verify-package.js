'use strict';
/** 独立复核交付包：ZIP 结构/CRC + 单文件 HTML 内联完整性与语法。 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.join(__dirname, '..');
const ZIP = path.join(ROOT, '项目轮盘-交付包.zip');
const HTML = path.join(ROOT, '项目轮盘-单文件版.html');
const checks = [];
const ck = (name, ok, detail) => checks.push({ name, ok: !!ok, detail: String(detail || '') });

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

ck('交付包存在', fs.existsSync(ZIP));
ck('单文件 HTML 存在', fs.existsSync(HTML));

if (fs.existsSync(ZIP)) {
  const buf = fs.readFileSync(ZIP);
  let eocdAt = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocdAt = i; break; }
  }
  ck('ZIP EOCD 签名有效', eocdAt >= 0, 'at=' + eocdAt);
  if (eocdAt >= 0) {
    const count = buf.readUInt16LE(eocdAt + 10);
    const cdSize = buf.readUInt32LE(eocdAt + 12);
    const cdAt = buf.readUInt32LE(eocdAt + 16);
    ck('中央目录落点正确', cdAt + cdSize === eocdAt, 'cdAt=' + cdAt + ' size=' + cdSize);
    let p = cdAt, okCrc = true, names = [];
    for (let i = 0; i < count; i++) {
      if (buf.readUInt32LE(p) !== 0x02014b50) { okCrc = false; break; }
      const crc = buf.readUInt32LE(p + 16);
      const size = buf.readUInt32LE(p + 24);
      const fnLen = buf.readUInt16LE(p + 28);
      const localAt = buf.readUInt32LE(p + 42);
      names.push(buf.toString('utf8', p + 46, p + 46 + fnLen));
      const dataAt = localAt + 30 + buf.readUInt16LE(localAt + 26) + buf.readUInt16LE(localAt + 28);
      if (crc32(buf.subarray(dataAt, dataAt + size)) !== crc) okCrc = false;
      p += 46 + fnLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    }
    ck('全部条目 CRC 校验通过', okCrc, 'entries=' + count);
    ck('条目数量合理', count >= 30, 'entries=' + count);
    for (const must of ['项目轮盘/README.md', '项目轮盘/main.js',
      '项目轮盘/单文件预览版.html', '项目轮盘/怎么运行.md',
      '项目轮盘/docs/QA-REPORT.md']) {
      ck('包含 ' + must, names.includes(must));
    }
    ck('未打包 node_modules', !names.some((n) => n.includes('node_modules')));
    ck('未打包工作日志', !names.some((n) => n.includes('.workbuddy')));
  }
}

if (fs.existsSync(HTML)) {
  const html = fs.readFileSync(HTML, 'utf8');
  const external = html.match(/(?:src|href)="[^"]+\.(?:js|css)"/gi) || [];
  ck('单文件零外部 JS/CSS 引用', external.length === 0, external.join(','));
  ck('单文件含内联样式与脚本', html.includes('<style>') && html.includes('<script>'));
  ck('单文件已移除 CSP 阻挡', !/Content-Security-Policy/.test(html));
  const m = html.match(/<script>\s*([\s\S]*?)\s*<\/script>/i);
  let syntaxOk = false, syntaxErr = '';
  if (m) {
    try { new vm.Script(m[1], { filename: 'single-file-inline.js' }); syntaxOk = true; }
    catch (e) { syntaxErr = e.message; }
  }
  ck('内联脚本语法可解析', syntaxOk, syntaxErr);
  for (const key of ['wheel-tooltip', 'btn-autodiscover', 'PW.bridge',
    "addEventListener('wheel'", 'autoDiscover', '450', 'lastWheelAt']) {
    ck('单文件含关键能力 ' + key, html.includes(key));
  }
}

const ok = checks.every((c) => c.ok);
console.log('VERIFY_PACKAGE_JSON=' + JSON.stringify({
  ok, total: checks.length, passed: checks.filter((c) => c.ok).length,
  failed: checks.filter((c) => !c.ok), checks
}));
process.exitCode = ok ? 0 : 1;
