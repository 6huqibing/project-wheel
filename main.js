'use strict';
/**
 * Electron 主进程。
 * 只读契约：扫描只调用 lib/scanner 里的 read*；所有写操作仅限 userData 与 %TEMP%。
 */
const { app, BrowserWindow, ipcMain, clipboard, shell, screen, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { scanRoots } = require('./lib/scanner');
const { discoverRoots } = require('./lib/discover');
const { loadIndex, saveIndex, resolveEngine, search, emptyIndex, ERRORS } = require('./lib/store');
const { collectFiles, validateManifest, renderPayload } = require('./lib/payload');
const { searchGitHub, GitHubError } = require('./lib/github');
const { cleanTempPayloads } = require('./lib/temp-payloads');
const { createProjectBundle } = require('./lib/project-bundle');
const { loadSkills, addGitHubSkill, removeSkill, mergeSkills } = require('./lib/skill-library');
const { isTrustedSender, validateConfigPatch, isIndexedPath,
  isGitHubRepositoryUrl } = require('./lib/ipc-policy');

const FMT_TO_TIER = Object.freeze({ brief: 1, standard: 2, full: 3 });
const DEFAULT_FMT = 'brief';                 // 默认值只在此显式声明
const TEMP_TTL_MS = 5 * 60 * 1000;
const VIRTUALIZE_THRESHOLD = 100;            // 与渲染层共享的阈值常量

const dataDir = () => path.join(app.getPath('userData'), 'project-wheel');
const tempDir = () => path.join(app.getPath('temp'), 'project-wheel-payloads');
const configFile = () => path.join(dataDir(), 'config.json');

const DEFAULT_CONFIG = Object.freeze({
  schemaVersion: 2, theme: 'light', viewMode: 'mini', dock: 'right', drawer: 'expanded',
  fmt: DEFAULT_FMT, roots: [], maxDepth: 3, alwaysOnTop: true,
  autoPaste: false, githubEnabled: false, clipboardFallback: true
});

let win = null;
let config = { ...DEFAULT_CONFIG };
let indexCache = null;
let tempCleanupTimer = null;
let githubSearchController = null;
const tempRegistry = new Map();

function resolveFmt(raw) {
  const fmt = (raw === undefined || raw === null || raw === '') ? DEFAULT_FMT : raw;
  if (!Object.prototype.hasOwnProperty.call(FMT_TO_TIER, fmt)) {
    throw new Error(`非法载荷档位 fmt=${String(fmt)}，允许值：${Object.keys(FMT_TO_TIER).join(' | ')}`);
  }
  return fmt;
}
function readConfig() {
  let parsed = {};
  try { parsed = JSON.parse(fs.readFileSync(configFile(), 'utf8')); }
  catch { return { ...DEFAULT_CONFIG }; }
  // 一次性迁移：旧版本默认「顶部横条」，现统一默认「右侧全高竖向面板」，并清除过时 schema
  if ((parsed.schemaVersion || 0) < 2) {
    const next = { ...DEFAULT_CONFIG, ...parsed, schemaVersion: 2, dock: 'right', drawer: 'expanded' };
    try { writeConfig(next); } catch { /* 写入失败不阻断启动 */ }
    return next;
  }
  // 启动一律回到贴边竖栏：不让上次残留的 full（接近全屏）状态把界面变成大白板
  return { ...DEFAULT_CONFIG, ...parsed, viewMode: 'mini' };
}
function writeConfig(next) {
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(configFile(), JSON.stringify(next, null, 2), 'utf8');
  return next;
}
function boundsFor(mode, dock, drawer) {
  const wa = screen.getPrimaryDisplay().workArea; // 仅按主显示器计算，多显示器/不同 DPI 未实测
  if (mode === 'full') {
    const w = Math.round(wa.width * 0.96), h = Math.round(wa.height * 0.94);
    return { x: wa.x + Math.round((wa.width - w) / 2), y: wa.y + Math.round((wa.height - h) / 2), w, h };
  }
  if (dock === 'right') {
    // 右侧：收起态 = 贴右缘的 56px 全高竖向悬浮条；展开态 = 272px 全高竖向侧栏
    // 两者都覆盖主显示器工作区「从上到下」，绝不白色全屏
    const collapsed = drawer === 'collapsed';
    const w = collapsed ? 56 : 272;
    const h = wa.height;                 // 全高：屏幕工作区从上到下
    return { x: wa.x + wa.width - w, y: wa.y, w, h };
  }
  const w = 960, h = 180;
  return { x: wa.x + Math.round((wa.width - w) / 2), y: wa.y + 8, w, h };
}
/** 右侧停靠时按「内容区宽度」定位，并用真实窗口宽度贴住屏幕右缘（Windows 会加不可见边框，直接算会溢出）。 */
function place(b) {
  if (config.viewMode === 'full') {
    win.setBounds({ x: b.x, y: b.y, width: b.w, height: b.h });
    return win.getBounds();
  }
  win.setContentSize(b.w, b.h);
  const wa = screen.getPrimaryDisplay().workArea;
  const g = win.getBounds();
  const x = config.dock === 'right' ? wa.x + wa.width - g.width - 8 : b.x;
  win.setBounds({ x: Math.round(x), y: b.y, width: g.width, height: g.height });
  return win.getBounds();
}
function createWindow(show) {
  const b = boundsFor(config.viewMode, config.dock, config.drawer);
  win = new BrowserWindow({
    x: b.x, y: b.y, width: b.w, height: b.h,
    frame: false, resizable: false, movable: true, show: show !== false,
    alwaysOnTop: config.alwaysOnTop, title: '本地项目轮盘',
    backgroundColor: config.theme === 'light' ? '#F4F7FB' : '#0B1220',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false
    }
  });
  place(b);
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  return win;
}
function applyBounds() {
  return place(boundsFor(config.viewMode, config.dock, config.drawer));
}
function cleanTemp(force) {
  return cleanTempPayloads(tempDir(), tempRegistry, { force, ttlMs: TEMP_TTL_MS });
}
function ensurePayloadTempDir() {
  const base = path.resolve(app.getPath('temp'));
  const target = path.resolve(tempDir());
  fs.mkdirSync(base, { recursive: true });
  let stat;
  try { stat = fs.lstatSync(target); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    fs.mkdirSync(target, { recursive: true, mode: 0o700 });
    stat = fs.lstatSync(target);
  }
  const expectedReal = path.join(fs.realpathSync(base), path.basename(target));
  if (stat.isSymbolicLink() || !stat.isDirectory() || path.relative(expectedReal, fs.realpathSync(target)) !== '') {
    throw Object.assign(new Error('临时目录不能是符号链接、junction 或越界路径'), { code: 'TEMP_DIR_UNSAFE' });
  }
  fs.chmodSync(target, 0o700);
  return target;
}
function removePartialPayload(file) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isSymbolicLink() && stat.isFile()) fs.unlinkSync(file);
  } catch { /* 创建失败时尽力清理，不掩盖原始错误 */ }
}
function preflightScanRoots(roots) {
  const validRoots = [];
  const errors = [];
  for (const root of roots) {
    try {
      const stat = fs.lstatSync(root);
      if (stat.isSymbolicLink()) {
        throw Object.assign(new Error('扫描根目录不能是符号链接'), { code: 'INVALID_ROOT_SYMLINK' });
      }
      if (!stat.isDirectory()) {
        throw Object.assign(new Error('扫描根目录必须是普通目录'), { code: 'INVALID_ROOT_NOT_DIRECTORY' });
      }
      fs.accessSync(root, fs.constants.R_OK);
      fs.readdirSync(root); // 权限位不足或映射盘断开时，以真实读取结果为准
      validRoots.push(root);
    } catch (error) {
      errors.push({ root, code: error.code || 'INVALID_ROOT', message: error.message });
    }
  }
  return { validRoots, errors };
}
function currentIndex() {
  if (!indexCache) indexCache = loadIndex(dataDir());
  return mergeSkills(indexCache, dataDir());
}
function searchableIndex(index) {
  return {
    ...index,
    skills: index.skills.map((skill) => skill.id && skill.id.startsWith('github:') ? {
      ...skill,
      contentSample: [skill.contentSample, skill.id, skill.url, (skill.topics || []).join(' '), skill.source]
        .filter(Boolean).join(' ')
    } : skill)
  };
}
function trusted(handler) {
  return (event, ...args) => {
    if (!isTrustedSender(event)) throw new Error('拒绝来自非应用主页面的 IPC 请求');
    return handler(event, ...args);
  };
}
const handle = (channel, handler) => ipcMain.handle(channel, trusted(handler));

handle('config:get', () => ({ ...config, engine: resolveEngine(), fmtDefault: DEFAULT_FMT,
  virtualizeThreshold: VIRTUALIZE_THRESHOLD }));
handle('config:set', (_e, patch) => {
  const next = validateConfigPatch(patch, config);
  if (next.fmt !== undefined) resolveFmt(next.fmt);
  config = writeConfig(next);
  if (win) win.setAlwaysOnTop(config.alwaysOnTop);
  return config;
});
handle('app:paths', () => ({ dataDir: dataDir(), tempDir: tempDir(), userData: app.getPath('userData') }));
handle('app:quit', () => { app.quit(); return true; });
handle('app:versions', () => ({ electron: process.versions.electron, node: process.versions.node }));

handle('index:read', () => {
  try { return { ok: true, index: currentIndex(), engine: resolveEngine(), config }; }
  catch (e) {
    return { ok: false, code: e.code || ERRORS.INDEX_CORRUPT, message: e.message,
      index: emptyIndex(), engine: resolveEngine(), config };
  }
});
handle('index:scan', (_e, args) => {
  const patch = {};
  if (args && args.roots !== undefined) patch.roots = args.roots;
  if (args && args.maxDepth !== undefined) patch.maxDepth = args.maxDepth;
  const valid = validateConfigPatch(patch, config);
  const roots = valid.roots || [];
  const maxDepth = valid.maxDepth || 3;
  if (!roots.length) return { ok: false, reason: '未配置扫描根目录（请在设置中添加）', index: currentIndex() };
  const { validRoots, errors } = preflightScanRoots(roots);
  const invalidRoots = errors.map((entry) => entry.root);
  const warnings = errors.map((entry) => `跳过不可读取的扫描根目录 ${entry.root}：${entry.message}`);
  if (!validRoots.length) {
    return {
      ok: false, reason: '所有扫描根目录均不可读取，已保留旧索引', errors, invalidRoots, warnings,
      index: currentIndex(), engine: resolveEngine()
    };
  }
  const idx = scanRoots(validRoots, { maxDepth });
  idx.engine = resolveEngine();
  saveIndex(dataDir(), idx);
  indexCache = idx;
  return {
    ok: true, index: currentIndex(), engine: resolveEngine(),
    ...(errors.length ? { errors, invalidRoots, warnings } : {})
  };
});
handle('index:autodiscover', (_e, args) => {
  // 冒烟测试不触碰真实主目录，保证自验收可重复且零隐私外扩
  if (process.argv.includes('--selftest')) {
    return { ok: false, reason: '冒烟测试跳过自动发现（避免扫描真实主目录）', index: currentIndex() };
  }
  const found = discoverRoots({ home: args && args.home });
  const merged = [...new Set([...(config.roots || []), ...found.roots])];
  const { validRoots, errors } = preflightScanRoots(merged);
  const invalidRoots = errors.map((entry) => entry.root);
  const warnings = errors.map((entry) => `跳过不可读取的扫描根目录 ${entry.root}：${entry.message}`);
  if (!validRoots.length) {
    return {
      ok: false, reason: '没有可读取的扫描根目录，已保留旧索引', errors, invalidRoots, warnings,
      index: currentIndex(), engine: resolveEngine(),
      discovery: { stats: found.stats, scope: found.scope, home: found.home }
    };
  }
  config = writeConfig({ ...config, roots: validRoots });
  const idx = scanRoots(validRoots, { maxDepth: config.maxDepth || 3 });
  idx.engine = resolveEngine();
  saveIndex(dataDir(), idx);
  indexCache = idx;
  return {
    ok: true, added: found.roots.length, roots: validRoots, index: currentIndex(),
    ...(errors.length ? { errors, invalidRoots, warnings } : {}),
    discovery: { stats: found.stats, scope: found.scope, home: found.home },
    engine: resolveEngine()
  };
});
handle('index:search', (_e, query) => search(searchableIndex(currentIndex()), query));
handle('skill:list', () => ({ ok: true, skills: loadSkills(dataDir()) }));
handle('skill:add-github', (_e, repo) => {
  const skill = addGitHubSkill(dataDir(), repo);
  return { ok: true, skill, index: currentIndex() };
});
handle('skill:remove', (_e, id) => {
  if (typeof id !== 'string' || !id.trim() || id.length > 200) throw new Error('非法技能 ID');
  const removed = removeSkill(dataDir(), id);
  return { ok: true, removed, index: currentIndex() };
});
handle('repo:open', async (_e, target) => {
  if (!isGitHubRepositoryUrl(target)) throw new Error('只能打开 GitHub 公开仓库页面');
  await shell.openExternal(target);
  return true;
});
handle('github:search', async (_e, args) => {
  if (githubSearchController) githubSearchController.abort();
  const controller = new AbortController();
  githubSearchController = controller;
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const result = await searchGitHub(args && args.query, {
      page: args && args.page,
      sort: args && args.sort,
      perPage: 12,
      signal: controller.signal
    });
    return { ok: true, ...result };
  } catch (error) {
    if (controller.signal.aborted) return { ok: false, code: 'ABORTED', message: '搜索已取消' };
    if (error instanceof GitHubError) return { ok: false, code: error.code, message: error.message };
    throw error;
  } finally {
    clearTimeout(timeout);
    if (githubSearchController === controller) githubSearchController = null;
  }
});

handle('payload:render', (_e, args) => {
  const fmt = resolveFmt(args && args.fmt !== undefined ? args.fmt : config.fmt);
  const tier = FMT_TO_TIER[fmt];
  const project = currentIndex().projects.find((p) => p.id === (args && args.projectId));
  if (!project) throw new Error(`未找到项目：${args && args.projectId}`);
  const stale = validateManifest(project);
  if (stale.stale) {
    throw Object.assign(new Error(
      `INDEX_STALE：哪一级=载荷内容校验；期望=与索引一致的 ${stale.rel}；实际=${stale.reason}。请重建索引。`
    ), { code: ERRORS.INDEX_STALE });
  }
  const rendered = renderPayload(project, tier, collectFiles(project, tier));
  return {
    ok: true, fmt, tier, tmpPath: '', expiresAt: 0,
    text: rendered.text, tokenEstimate: rendered.tokenEstimate,
    totalChars: rendered.totalChars, truncated: rendered.truncated,
    truncatedReason: rendered.truncatedReason, truncatedFiles: rendered.truncatedFiles,
    omittedFiles: rendered.omittedFiles, loadedFiles: rendered.loadedFiles
  };
});

handle('project:export', (_e, args) => {
  const projectId = args && args.projectId;
  const project = currentIndex().projects.find((entry) => entry.id === projectId);
  if (!project) throw new Error(`未找到项目：${projectId}`);
  const bundle = createProjectBundle(project);
  const dir = ensurePayloadTempDir();
  const file = path.join(dir, `bundle-${Date.now()}-${crypto.randomBytes(8).toString('hex')}.zip`);
  let fd;
  let created = false;
  try {
    fd = fs.openSync(file, 'wx', 0o600);
    created = true;
    fs.writeFileSync(fd, bundle.bytes);
    fs.chmodSync(file, 0o600);
  } catch (error) {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } }
    if (created) removePartialPayload(file);
    throw error;
  }
  try { fs.closeSync(fd); } catch { /* ignore */ }
  try {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size !== bundle.bytes.byteLength ||
        path.relative(fs.realpathSync(dir), fs.realpathSync(file)) !== path.basename(file)) {
      throw new Error('项目包写入校验失败');
    }
  } catch (error) {
    removePartialPayload(file);
    throw error;
  }
  const expiresAt = Date.now() + TEMP_TTL_MS;
  tempRegistry.set(file, expiresAt);
  shell.showItemInFolder(file);
  return {
    ok: true, path: file, expiresAt, bytes: bundle.bytes.byteLength,
    files: bundle.files, omittedFiles: bundle.omittedFiles,
    omittedReasons: bundle.omittedReasons
  };
});

handle('clipboard:write', (_e, text) => { clipboard.writeText(String(text || '')); return true; });
handle('temp:clean', () => ({ removed: cleanTemp(true) }));
handle('folder:open', (_e, target) => {
  if (!isIndexedPath(target, currentIndex(), 'projects')) throw new Error('只能打开已索引的项目目录');
  shell.showItemInFolder(target);
  return true;
});
handle('app:pick-dir', async () => {
  const r = await dialog.showOpenDialog({ properties: ['openDirectory'], title: '选择本地项目根目录' });
  if (r.canceled || !r.filePaths || !r.filePaths.length) return { ok: false, canceled: true };
  return { ok: true, path: r.filePaths[0] };
});

handle('window:set-mode', (_e, mode) => {
  if (!['mini', 'full'].includes(mode)) throw new Error(`非法视图模式：${mode}`);
  config = writeConfig({ ...config, viewMode: mode });
  return { mode, bounds: applyBounds() };
});
handle('window:set-dock', (_e, dock) => {
  if (!['top', 'right'].includes(dock)) throw new Error(`非法停靠位置：${dock}`);
  // 切到右侧直接展示全高竖向面板；切回顶部恢复展开（顶部无收起概念）
  const drawer = 'expanded';
  config = writeConfig({ ...config, dock, drawer });
  return { dock, drawer, bounds: applyBounds() };
});
handle('window:set-drawer', (_e, drawer) => {
  if (!['collapsed', 'expanded'].includes(drawer)) throw new Error(`非法抽屉状态：${drawer}`);
  config = writeConfig({ ...config, drawer });
  return { drawer, bounds: applyBounds() };
});

async function smokeTest() {
  const errors = [];
  const w = createWindow(false);
  w.webContents.on('console-message', (details) => { if (details.level >= 2) errors.push(details.message); });
  w.webContents.on('render-process-gone', () => errors.push('renderer process gone'));
  let rendererSelfTest = null;
  try {
    await new Promise((resolve, reject) => {
      w.webContents.once('did-finish-load', resolve);
      setTimeout(() => reject(new Error('renderer load timeout')), 15000);
    });
    await new Promise((r) => setTimeout(r, 1200));
    rendererSelfTest = await w.webContents.executeJavaScript(
      'window.PW && window.PW.selfTest ? window.PW.selfTest() : null');
  } catch (e) {
    errors.push(e.message);
  }
  console.log('SELFTEST_JSON=' + JSON.stringify({
    electron: process.versions.electron, node: process.versions.node,
    engine: resolveEngine().engine, sqliteProbe: resolveEngine().sqliteProbe,
    rendererErrors: errors, rendererSelfTest,
    ok: errors.length === 0 && !!rendererSelfTest && rendererSelfTest.ok === true
  }));
  cleanTemp(true);
  app.quit();
}

// 轮盘与全图均为 2D 绘制，不依赖 GPU；关闭硬件加速以兼容无 GPU / 受限环境
app.disableHardwareAcceleration();

app.whenReady().then(() => {
  cleanTemp(false);
  tempCleanupTimer = setInterval(() => {
    try { cleanTemp(false); } catch { /* 清理失败不阻断主进程，下个周期重试 */ }
  }, TEMP_TTL_MS);
  tempCleanupTimer.unref();
  config = readConfig();
  const eng = resolveEngine();
  console.log('[project-wheel] engine=' + eng.engine + ' chain=' + eng.chain.join('>') +
    ' skip=' + eng.chain.slice(0, -1).join(',') + ' reason=前两级未启用/未实测（显式跳级留痕）');
  if (process.argv.includes('--selftest')) smokeTest();
  else createWindow(true);
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  if (githubSearchController) githubSearchController.abort();
  if (tempCleanupTimer) clearInterval(tempCleanupTimer);
  tempCleanupTimer = null;
  try { cleanTemp(true); } catch { /* ignore */ }
});
