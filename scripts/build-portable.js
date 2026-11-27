'use strict';
/**
 * 生成自包含便携目录：把 Electron 运行时 + 最小源码集合复制到 项目轮盘-便携版/。
 * 拷到任意 Windows 电脑后双击「双击启动.bat」即可运行，无需 Node / npm / 安装。
 * 不改动原项目任何文件。
 */
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '项目轮盘-便携版');
const DIST = path.join(ROOT, 'node_modules', 'electron', 'dist');

const FILES = [
  'package.json', 'main.js', 'preload.js', 'README.md', '怎么运行.md', '封装上传说明.md',
  'app/index.html', 'app/tokens.css', 'app/styles.css', 'app/icons.js',
  'app/bridge.js', 'app/wheel.js', 'app/graph.js', 'app/app.js',
  'lib/scanner.js', 'lib/discover.js', 'lib/store.js', 'lib/payload.js', 'lib/icon.js'
];

function copyFile(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  try { fs.copyFileSync(src, dst); }
  catch (e) {
    // Windows 上 .pak/.dll 可能被占用；目标已存在且大小一致时视为无需更新
    if (['EBUSY', 'EPERM', 'EACCES'].includes(e.code) && fs.existsSync(dst) &&
      fs.statSync(dst).size === fs.statSync(src).size) return;
    throw e;
  }
}
function copyDir(src, dst, stat) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d, stat);
    else { copyFile(s, d); stat.files++; stat.bytes += fs.statSync(s).size; }
  }
}
function countDir(dir, stat) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) countDir(p, stat);
    else { stat.files++; stat.bytes += fs.statSync(p).size; }
  }
}

const started = Date.now();
const stat = { files: 0, bytes: 0 };
fs.mkdirSync(OUT, { recursive: true });
for (const rel of FILES) {
  const src = path.join(ROOT, rel);
  if (fs.existsSync(src)) copyFile(src, path.join(OUT, rel));
}
// Electron 二进制不随源码变化；已完整则跳过整轮复制，避开 Windows 文件锁
const runtimeDir = path.join(OUT, 'runtime');
const runtimeReady = fs.existsSync(path.join(runtimeDir, 'electron.exe')) &&
  fs.readdirSync(runtimeDir).length >= 10;
if (runtimeReady) countDir(runtimeDir, stat);
else copyDir(DIST, runtimeDir, stat);

fs.writeFileSync(path.join(OUT, '双击启动.bat'), [
  '@echo off',
  'cd /d "%~dp0"',
  'rem Portable build: no Node, no npm, no install required.',
  'set "ELECTRON_RUN_AS_NODE="',
  'if not exist "runtime\\electron.exe" (',
  '  echo [ERROR] Electron runtime missing. Copy the WHOLE folder, not just this file.',
  '  pause',
  '  exit /b 1',
  ')',
  'start "" "runtime\\electron.exe" "."',
  ''
].join('\r\n'), 'utf8');

fs.writeFileSync(path.join(OUT, '兼容启动.bat'), [
  '@echo off',
  'cd /d "%~dp0"',
  'rem Use this if the GPU process crashes in a restricted environment.',
  'set "ELECTRON_RUN_AS_NODE="',
  'start "" "runtime\\electron.exe" "." --disable-gpu --disable-gpu-compositing --disable-software-rasterizer --no-sandbox',
  ''
].join('\r\n'), 'utf8');

fs.writeFileSync(path.join(OUT, '使用说明.txt'), [
  '项目轮盘 便携版（Windows）',
  '',
  '1. 双击「双击启动.bat」即可运行，无需安装 Node / npm / 任何依赖。',
  '2. 整个文件夹可以拷到其它 Windows 电脑直接运行；不要只拷贝 bat 文件。',
  '3. 若启动时报 GPU 进程错误，改用「兼容启动.bat」。',
  '4. 首次启动会自动识别本机项目（只读、限定范围），可在设置里删改。',
  '5. Mac 不能运行本目录；请改用「项目轮盘-单文件版.html」，用浏览器打开即可。',
  '6. 完整功能版才有自动发现、系统级拖拽与三档载荷；单文件 HTML 是简约预览版。',
  '7. 点顶栏「切到右侧」会收起成右缘 52px 悬浮标识；点它或向左拖拽即拉出，Esc 收起；标识上有关闭按钮。',
  '8. 双击悬浮标识或点「放大全屏」可放大整个界面；放大后点「缩小贴边」或按 Esc 缩回右缘。',
  ''
].join('\r\n'), 'utf8');

console.log('PORTABLE_JSON=' + JSON.stringify({
  out: '项目轮盘-便携版/', sourceFiles: FILES.length,
  runtimeFiles: stat.files, runtimeMB: Math.round(stat.bytes / 1048576),
  totalMB: Math.round((stat.bytes + FILES.reduce((n, f) => {
    const p = path.join(ROOT, f);
    return n + (fs.existsSync(p) ? fs.statSync(p).size : 0);
  }, 0)) / 1048576),
  elapsedMs: Date.now() - started,
  hasExe: fs.existsSync(path.join(OUT, 'runtime', 'electron.exe'))
}));
