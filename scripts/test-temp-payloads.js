'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const { unzipSync, strFromU8 } = require('fflate');

const ROOT = path.resolve(__dirname, '..');
const MAIN_FILE = path.join(ROOT, 'main.js');
const MAIN_SOURCE = fs.readFileSync(MAIN_FILE, 'utf8');
const TTL_MS = 5 * 60 * 1000;

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'project-wheel-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function cleaner() {
  return require('../lib/temp-payloads').cleanTempPayloads;
}

function writeFile(file, text = 'payload') {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  return file;
}

function directoryLink(target, link) {
  try {
    fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
    return true;
  } catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) return false;
    throw error;
  }
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function makeProject(root, name) {
  const dir = path.join(root, name);
  writeFile(path.join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0' }));
  writeFile(path.join(dir, 'README.md'), `# ${name}\n`);
  return dir;
}

async function loadMain({ root, fsImpl = fs }) {
  const handlers = new Map();
  const events = new Map();
  const intervals = [];
  const clearedIntervals = [];
  const windows = [];
  const userData = path.join(root, 'user-data');
  const temp = path.join(root, 'app-temp');
  const trustedFrame = { url: pathToFileURL(path.join(ROOT, 'app', 'index.html')).href };
  const messages = [];
  const clipboardWrites = [];
  const shownItems = [];
  const event = {
    senderFrame: trustedFrame,
    sender: {
      mainFrame: trustedFrame,
      send(channel, payload) { messages.push({ channel, payload }); },
      startDrag(payload) { messages.push({ channel: 'native-drag', payload }); }
    }
  };

  const electron = {
    app: {
      getPath(name) {
        if (name === 'userData') return userData;
        if (name === 'temp') return temp;
        throw new Error(`unexpected app path: ${name}`);
      },
      disableHardwareAcceleration() {},
      whenReady() { return Promise.resolve(); },
      on(name, handler) {
        if (!events.has(name)) events.set(name, []);
        events.get(name).push(handler);
      },
      quit() {}
    },
    BrowserWindow: class {
      constructor(options) {
        this.options = { ...options };
        this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height };
        windows.push(this);
      }
      setContentSize(width, height) {
        this.contentSize = { width, height };
        this.bounds = { ...this.bounds, width: width + 16, height: height + 38 };
      }
      getBounds() { return { ...this.bounds }; }
      setBounds(bounds) { this.bounds = { ...bounds }; return this.getBounds(); }
      setAlwaysOnTop() {}
      loadFile() {}
    },
    ipcMain: {
      handle(channel, handler) { handlers.set(channel, handler); },
      on(name, handler) {
        if (!events.has(name)) events.set(name, []);
        events.get(name).push(handler);
      }
    },
    clipboard: { writeText(text) { clipboardWrites.push(text); } },
    shell: { showItemInFolder(target) { shownItems.push(target); } },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
    nativeImage: { createFromDataURL() { return {}; } },
    dialog: {}
  };

  const localRequire = createRequire(MAIN_FILE);
  const sandbox = {
    require(id) {
      if (id === 'electron') return electron;
      if (id === 'node:fs') return fsImpl;
      return localRequire(id);
    },
    __dirname: ROOT,
    __filename: MAIN_FILE,
    process,
    Buffer,
    URL,
    AbortSignal,
    console: { log() {} },
    setTimeout,
    clearTimeout,
    setInterval(callback, delay) {
      const timer = {
        callback,
        delay,
        unreferenced: false,
        unref() { this.unreferenced = true; }
      };
      intervals.push(timer);
      return timer;
    },
    clearInterval(timer) { clearedIntervals.push(timer); }
  };
  vm.runInNewContext(MAIN_SOURCE, sandbox, { filename: MAIN_FILE });
  await new Promise((resolve) => setImmediate(resolve));

  return {
    userData,
    temp,
    intervals,
    clearedIntervals,
    windows,
    handlers,
    events,
    messages,
    clipboardWrites,
    shownItems,
    event,
    invoke(channel, args) {
      const handler = handlers.get(channel);
      assert.equal(typeof handler, 'function', `missing IPC handler ${channel}`);
      return handler(event, args);
    },
    emit(name, ...args) {
      const eventArgs = name === 'drag:start' ? [event, ...args] : args;
      for (const handler of events.get(name) || []) handler(...eventArgs);
    }
  };
}

test('TTL cleanup removes only stale card markdown files by mtime', (t) => {
  const root = fixture(t);
  const temp = path.join(root, 'project-wheel-payloads');
  const now = Date.UTC(2026, 10, 28, 12);
  const stale = writeFile(path.join(temp, 'card-stale.md'));
  const boundary = writeFile(path.join(temp, 'card-boundary.md'));
  const fresh = writeFile(path.join(temp, 'card-fresh.md'));
  const unrelated = writeFile(path.join(temp, 'notes.md'));
  const otherExtension = writeFile(path.join(temp, 'card-other.txt'));
  fs.mkdirSync(path.join(temp, 'card-directory.md'));
  fs.utimesSync(stale, new Date(now - TTL_MS - 1000), new Date(now - TTL_MS - 1000));
  fs.utimesSync(boundary, new Date(now - TTL_MS), new Date(now - TTL_MS));
  fs.utimesSync(fresh, new Date(now), new Date(now));
  fs.utimesSync(unrelated, new Date(now - TTL_MS - 1000), new Date(now - TTL_MS - 1000));
  fs.utimesSync(otherExtension, new Date(now - TTL_MS - 1000), new Date(now - TTL_MS - 1000));

  const removed = cleaner()(temp, new Map(), { now, ttlMs: TTL_MS });

  assert.equal(removed, 2);
  assert.equal(fs.existsSync(stale), false);
  assert.equal(fs.existsSync(boundary), false);
  assert.equal(fs.existsSync(fresh), true);
  assert.equal(fs.existsSync(unrelated), true);
  assert.equal(fs.existsSync(otherExtension), true);
  assert.equal(fs.statSync(path.join(temp, 'card-directory.md')).isDirectory(), true);
});

test('TTL cleanup recognizes stale bundle ZIP files and preserves fresh or unrelated files', (t) => {
  const root = fixture(t);
  const temp = path.join(root, 'project-wheel-payloads');
  const now = Date.UTC(2026, 10, 28, 12);
  const stale = writeFile(path.join(temp, 'bundle-stale.zip'), 'zip');
  const boundary = writeFile(path.join(temp, 'bundle-boundary.zip'), 'zip');
  const fresh = writeFile(path.join(temp, 'bundle-fresh.zip'), 'zip');
  const unrelated = writeFile(path.join(temp, 'archive.zip'), 'zip');
  const wrongName = writeFile(path.join(temp, 'bundle-not-zip.txt'), 'text');
  fs.mkdirSync(path.join(temp, 'bundle-directory.zip'));
  fs.utimesSync(stale, new Date(now - TTL_MS - 1000), new Date(now - TTL_MS - 1000));
  fs.utimesSync(boundary, new Date(now - TTL_MS), new Date(now - TTL_MS));
  fs.utimesSync(fresh, new Date(now), new Date(now));

  const removed = cleaner()(temp, new Map(), { now, ttlMs: TTL_MS });

  assert.equal(removed, 2);
  assert.equal(fs.existsSync(stale), false);
  assert.equal(fs.existsSync(boundary), false);
  assert.equal(fs.existsSync(fresh), true);
  assert.equal(fs.existsSync(unrelated), true);
  assert.equal(fs.existsSync(wrongName), true);
  assert.equal(fs.statSync(path.join(temp, 'bundle-directory.zip')).isDirectory(), true);
});

test('forced cleanup handles registered card and bundle payloads together', (t) => {
  const root = fixture(t);
  const temp = path.join(root, 'project-wheel-payloads');
  const now = Date.UTC(2026, 10, 28, 12);
  const card = writeFile(path.join(temp, 'card-active.md'));
  const bundle = writeFile(path.join(temp, 'bundle-active.zip'), 'zip');
  const registry = new Map([[card, now + TTL_MS], [bundle, now + TTL_MS]]);

  assert.equal(cleaner()(temp, registry, { now }), 0);
  assert.equal(cleaner()(temp, registry, { force: true, now }), 2);
  assert.equal(registry.size, 0);
  assert.equal(fs.existsSync(card), false);
  assert.equal(fs.existsSync(bundle), false);
});

test('forced cleanup handles registry and disk without deleting unrelated paths', (t) => {
  const root = fixture(t);
  const temp = path.join(root, 'project-wheel-payloads');
  const now = Date.UTC(2026, 10, 28, 12);
  const expired = writeFile(path.join(temp, 'card-expired.md'));
  const active = writeFile(path.join(temp, 'card-active.md'));
  const unregistered = writeFile(path.join(temp, 'card-unregistered.md'));
  const unrelated = writeFile(path.join(temp, 'notes.md'));
  const outside = writeFile(path.join(root, 'card-outside.md'));
  const missing = path.join(temp, 'card-missing.md');
  const registry = new Map([
    [expired, now - 1],
    [active, now + TTL_MS],
    [unrelated, now - 1],
    [outside, now - 1],
    [missing, now - 1]
  ]);

  const removed = cleaner()(temp, registry, { force: true, now, ttlMs: TTL_MS });

  assert.equal(removed, 3);
  for (const file of [expired, active, unregistered]) assert.equal(fs.existsSync(file), false);
  assert.equal(fs.existsSync(unrelated), true);
  assert.equal(fs.existsSync(outside), true);
  assert.equal(registry.has(expired), false);
  assert.equal(registry.has(active), false);
  assert.equal(registry.has(unrelated), true);
  assert.equal(registry.has(outside), true);
  assert.equal(registry.has(missing), true);
});

test('a registry entry is removed only after unlink succeeds', (t) => {
  const root = fixture(t);
  const temp = path.join(root, 'project-wheel-payloads');
  const file = writeFile(path.join(temp, 'card-locked.md'));
  const registry = new Map([[file, 0]]);
  let fail = true;
  const fsImpl = {
    ...fs,
    unlinkSync(target) {
      if (fail && target === file) throw Object.assign(new Error('locked'), { code: 'EBUSY' });
      return fs.unlinkSync(target);
    }
  };
  const options = { now: Date.UTC(2026, 10, 28, 12), ttlMs: TTL_MS, fsImpl };

  assert.equal(cleaner()(temp, registry, options), 0);
  assert.equal(registry.has(file), true);
  assert.equal(fs.existsSync(file), true);

  fail = false;
  assert.equal(cleaner()(temp, registry, options), 1);
  assert.equal(registry.has(file), false);
  assert.equal(fs.existsSync(file), false);
});

test('payload symlinks are neither followed nor unregistered', (t) => {
  const root = fixture(t);
  const temp = path.join(root, 'project-wheel-payloads');
  const target = writeFile(path.join(root, 'outside.md'), 'keep');
  fs.mkdirSync(temp, { recursive: true });
  const link = path.join(temp, 'card-link.md');
  let linked = true;
  try { fs.symlinkSync(target, link); } catch (error) {
    if (!['EPERM', 'EACCES'].includes(error.code)) throw error;
    linked = false;
  }
  if (!linked) return t.skip('file symlinks are unavailable');
  const registry = new Map([[link, 0]]);

  assert.equal(cleaner()(temp, registry, { force: true }), 0);
  assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
  assert.equal(fs.readFileSync(target, 'utf8'), 'keep');
  assert.equal(registry.has(link), true);
});

test('bundle ZIP symlinks are neither followed nor unregistered', (t) => {
  const root = fixture(t);
  const temp = path.join(root, 'project-wheel-payloads');
  const target = writeFile(path.join(root, 'outside.zip'), 'keep');
  fs.mkdirSync(temp, { recursive: true });
  const link = path.join(temp, 'bundle-link.zip');
  try { fs.symlinkSync(target, link); }
  catch (error) {
    if (!['EPERM', 'EACCES'].includes(error.code)) throw error;
    return t.skip('file symlinks are unavailable');
  }
  const registry = new Map([[link, 0]]);

  assert.equal(cleaner()(temp, registry, { force: true }), 0);
  assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
  assert.equal(fs.readFileSync(target, 'utf8'), 'keep');
  assert.equal(registry.has(link), true);
});

test('a symlinked application temp directory is not traversed', (t) => {
  const root = fixture(t);
  const target = path.join(root, 'outside-temp');
  const file = writeFile(path.join(target, 'card-keep.md'));
  const temp = path.join(root, 'project-wheel-payloads');
  if (!directoryLink(target, temp)) return t.skip('directory links are unavailable');
  const registry = new Map([[file, 0]]);

  assert.equal(cleaner()(temp, registry, { force: true }), 0);
  assert.equal(fs.existsSync(file), true);
  assert.equal(registry.has(file), true);
});

test('main startup and timer clean stale files, unref, and quit force-cleans', async (t) => {
  const root = fixture(t);
  const temp = path.join(root, 'app-temp', 'project-wheel-payloads');
  const stale = writeFile(path.join(temp, 'card-stale.md'));
  const fresh = writeFile(path.join(temp, 'card-fresh.md'));
  const unrelated = writeFile(path.join(temp, 'notes.md'));
  const old = new Date(Date.now() - TTL_MS - 1000);
  fs.utimesSync(stale, old, old);

  const main = await loadMain({ root });

  assert.equal(fs.existsSync(stale), false);
  assert.equal(fs.existsSync(fresh), true);
  assert.equal(main.intervals.length, 1);
  assert.equal(main.intervals[0].delay, TTL_MS);
  assert.equal(main.intervals[0].unreferenced, true);

  const later = writeFile(path.join(temp, 'card-later.md'));
  fs.utimesSync(later, old, old);
  main.intervals[0].callback();
  assert.equal(fs.existsSync(later), false);

  main.emit('before-quit');
  assert.equal(fs.existsSync(fresh), false);
  assert.equal(fs.existsSync(unrelated), true);
  assert.deepEqual(main.clearedIntervals, [main.intervals[0]]);
});

test('index scan reports every invalid root and preserves the old index when none are valid', async (t) => {
  const root = fixture(t);
  const project = makeProject(path.join(root, 'projects'), 'old-project');
  const missing = path.join(root, 'missing-drive');
  const regularFile = writeFile(path.join(root, 'not-a-directory'));
  const main = await loadMain({ root });
  const oldResult = main.invoke('index:scan', { roots: [project], maxDepth: 3 });
  assert.equal(oldResult.ok, true);
  const indexFile = path.join(main.userData, 'project-wheel', 'index.json');
  const before = fs.readFileSync(indexFile, 'utf8');
  const roots = [missing, regularFile];

  const result = main.invoke('index:scan', { roots, maxDepth: 3 });

  assert.equal(result.ok, false);
  assert.deepEqual(plain(result.errors.map((entry) => entry.root)), roots);
  assert.deepEqual(plain(result.invalidRoots), roots);
  assert.equal(result.index.scannedAt, oldResult.index.scannedAt);
  assert.equal(result.index.projects[0].absPath, project);
  assert.equal(fs.readFileSync(indexFile, 'utf8'), before);
});

test('index scan rejects a symlink root instead of following it', async (t) => {
  const root = fixture(t);
  const project = makeProject(path.join(root, 'projects'), 'linked-project');
  const link = path.join(root, 'linked-root');
  if (!directoryLink(project, link)) return t.skip('directory links are unavailable');
  const main = await loadMain({ root });

  const result = main.invoke('index:scan', { roots: [link], maxDepth: 3 });

  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].root, link);
  assert.equal(result.errors[0].code, 'INVALID_ROOT_SYMLINK');
  assert.equal(result.index.projects.length, 0);
  assert.equal(fs.existsSync(path.join(main.userData, 'project-wheel', 'index.json')), false);
});

test('partial scan skips invalid roots, warns, and replaces rather than merges old projects', async (t) => {
  const root = fixture(t);
  const oldProject = makeProject(path.join(root, 'projects'), 'old-project');
  const newProject = makeProject(path.join(root, 'projects'), 'new-project');
  const missing = path.join(root, 'missing-drive');
  const main = await loadMain({ root });
  main.invoke('index:scan', { roots: [oldProject], maxDepth: 3 });

  const result = main.invoke('index:scan', { roots: [newProject, missing], maxDepth: 3 });

  assert.equal(result.ok, true);
  assert.ok(Array.isArray(result.invalidRoots), 'partial scan must identify invalid roots');
  assert.deepEqual(plain(result.invalidRoots), [missing]);
  assert.equal(result.warnings.length, 1);
  assert.equal(result.errors.length, 1);
  assert.deepEqual(plain(result.index.roots), [newProject]);
  assert.deepEqual(result.index.projects.map((entry) => entry.absPath), [newProject]);
  const saved = JSON.parse(fs.readFileSync(path.join(main.userData, 'project-wheel', 'index.json'), 'utf8'));
  assert.deepEqual(saved.roots, [newProject]);
  assert.equal(saved.projects.some((entry) => entry.absPath === oldProject), false);
});

test('autodiscovery skips stale configured roots and preserves the index when none are valid', async (t) => {
  const root = fixture(t);
  const home = path.join(root, 'home');
  const oldProject = makeProject(path.join(root, 'projects'), 'old-project');
  const missing = path.join(root, 'missing-drive');
  const main = await loadMain({ root });
  main.invoke('index:scan', { roots: [oldProject], maxDepth: 3 });
  main.invoke('config:set', { roots: [missing] });

  const result = main.invoke('index:autodiscover', { home });

  assert.equal(result.ok, false);
  assert.equal(result.reason, '没有可读取的扫描根目录，已保留旧索引');
  assert.deepEqual(plain(result.invalidRoots), [missing]);
  assert.equal(result.index.projects[0].absPath, oldProject);
});

test('payload rendering returns text without creating a drag file', async (t) => {
  const root = fixture(t);
  const project = makeProject(path.join(root, 'projects'), 'text-only');
  const main = await loadMain({ root });
  const scanned = main.invoke('index:scan', { roots: [project], maxDepth: 3 });
  const payload = main.invoke('payload:render', { projectId: scanned.index.projects[0].id, fmt: 'brief' });
  assert.equal(payload.ok, true);
  assert.match(payload.text, /text-only/);
  assert.equal(payload.tmpPath, '');
  assert.equal(fs.existsSync(path.join(main.temp, 'project-wheel-payloads')), false);
});

test('top dock uses a compact 960 by 180 content area', async (t) => {
  const root = fixture(t);
  const main = await loadMain({ root });

  const result = main.invoke('window:set-dock', 'top');

  assert.equal(result.dock, 'top');
  assert.deepEqual(main.windows[0].contentSize, { width: 960, height: 180 });
});

test('project:export requests private directory and file permissions', async (t) => {
  const root = fixture(t);
  const project = makeProject(path.join(root, 'projects'), 'private-export');
  const modes = { mkdir: [], open: [], chmod: [] };
  const fsImpl = {
    ...fs,
    mkdirSync(file, options) { modes.mkdir.push(options && options.mode); return fs.mkdirSync(file, options); },
    openSync(file, flags, mode) { modes.open.push(mode); return fs.openSync(file, flags, mode); },
    chmodSync(file, mode) { modes.chmod.push(mode); return fs.chmodSync(file, mode); }
  };
  const main = await loadMain({ root, fsImpl });
  const scanned = main.invoke('index:scan', { roots: [project], maxDepth: 3 });
  const result = main.invoke('project:export', { projectId: scanned.index.projects[0].id });
  assert.equal(result.ok, true);
  assert.ok(modes.mkdir.includes(0o700));
  assert.ok(modes.open.includes(0o600));
  assert.ok(modes.chmod.includes(0o700) && modes.chmod.includes(0o600));
});

test('project:export creates a ZIP, registers TTL, and opens its folder', async (t) => {
  const root = fixture(t);
  const project = makeProject(path.join(root, 'projects'), 'export-project');
  writeFile(path.join(project, 'src', 'main.js'), 'console.log("export");\n');
  const main = await loadMain({ root });
  const scanned = main.invoke('index:scan', { roots: [project], maxDepth: 3 });
  const projectId = scanned.index.projects[0].id;
  const before = Date.now();

  const result = main.invoke('project:export', { projectId });
  const archive = unzipSync(fs.readFileSync(result.path));

  assert.equal(result.ok, true);
  assert.equal(path.dirname(result.path), path.join(main.temp, 'project-wheel-payloads'));
  assert.match(path.basename(result.path), /^bundle-.+\.zip$/);
  assert.equal(result.bytes, fs.statSync(result.path).size);
  assert.ok(result.expiresAt >= before + TTL_MS && result.expiresAt <= Date.now() + TTL_MS);
  assert.ok(result.files.includes('src/main.js'));
  assert.match(strFromU8(archive['START-HERE.md']), /项目源码快照/);
  assert.equal(strFromU8(archive['project/src/main.js']), 'console.log("export");\n');
  assert.deepEqual(main.shownItems, [result.path]);

  const cleaned = main.invoke('temp:clean');
  assert.ok(cleaned.removed >= 1);
  assert.equal(fs.existsSync(result.path), false);
});

test('project:export rejects unknown projects without creating or opening a file', async (t) => {
  const root = fixture(t);
  const main = await loadMain({ root });

  assert.throws(() => main.invoke('project:export', { projectId: 'missing' }), /未找到项目/);
  assert.equal(fs.existsSync(path.join(main.temp, 'project-wheel-payloads')), false);
  assert.deepEqual(main.shownItems, []);
});

test('project:export rejects stale manifests without creating or opening a file', async (t) => {
  const root = fixture(t);
  const project = makeProject(path.join(root, 'projects'), 'stale-export');
  const main = await loadMain({ root });
  const scanned = main.invoke('index:scan', { roots: [project], maxDepth: 3 });
  fs.appendFileSync(path.join(project, 'README.md'), '\nchanged\n');

  assert.throws(() => main.invoke('project:export', {
    projectId: scanned.index.projects[0].id
  }), (error) => error.code === 'INDEX_STALE');
  assert.equal(fs.existsSync(path.join(main.temp, 'project-wheel-payloads')), false);
  assert.deepEqual(main.shownItems, []);
});

test('project:export does not delete an existing file when exclusive creation collides', async (t) => {
  const root = fixture(t);
  const project = makeProject(path.join(root, 'projects'), 'collision-export');
  let raced = false;
  const fsImpl = {
    ...fs,
    openSync(file, flags) {
      if (!raced && flags === 'wx') {
        raced = true;
        fs.writeFileSync(file, 'existing payload');
      }
      return fs.openSync(file, flags);
    }
  };
  const main = await loadMain({ root, fsImpl });
  const scanned = main.invoke('index:scan', { roots: [project], maxDepth: 3 });

  assert.throws(() => main.invoke('project:export', {
    projectId: scanned.index.projects[0].id
  }), (error) => error.code === 'EEXIST');
  assert.equal(raced, true);
  const files = fs.readdirSync(path.join(main.temp, 'project-wheel-payloads'));
  assert.equal(files.length, 1);
  assert.equal(fs.readFileSync(path.join(main.temp, 'project-wheel-payloads', files[0]), 'utf8'), 'existing payload');
  assert.deepEqual(main.shownItems, []);
});

test('project:export refuses a symlinked payload directory', async (t) => {
  const root = fixture(t);
  const project = makeProject(path.join(root, 'projects'), 'safe-export');
  const outside = path.join(root, 'outside-temp');
  const tempPayloads = path.join(root, 'app-temp', 'project-wheel-payloads');
  fs.mkdirSync(outside, { recursive: true });
  fs.mkdirSync(path.dirname(tempPayloads), { recursive: true });
  if (!directoryLink(outside, tempPayloads)) return t.skip('directory links are unavailable');
  const main = await loadMain({ root });
  const scanned = main.invoke('index:scan', { roots: [project], maxDepth: 3 });

  assert.throws(() => main.invoke('project:export', {
    projectId: scanned.index.projects[0].id
  }), /临时目录/);
  assert.deepEqual(fs.readdirSync(outside), []);
  assert.deepEqual(main.shownItems, []);
});

const githubRepo = {
  id: 'owner/ipc-skill', fullName: 'owner/ipc-skill', name: 'ipc-skill',
  description: 'IPC 持久化技能用途', url: 'https://github.com/owner/ipc-skill',
  stars: 12, forks: 3, language: 'JavaScript', topics: ['ipc-persistence-topic']
};

function customSkillIds(result) {
  return result.index.skills.filter((skill) => skill.id === 'github:owner/ipc-skill').map((skill) => skill.id);
}

test('GitHub skill IPC persists, lists, merges into every index path, and searches metadata', async (t) => {
  const root = fixture(t);
  const project = makeProject(path.join(root, 'projects'), 'ipc-project');
  const main = await loadMain({ root });
  assert.deepEqual(plain(main.invoke('skill:list').skills), []);

  const added = main.invoke('skill:add-github', githubRepo);
  assert.equal(added.ok, true);
  assert.equal(added.skill.id, 'github:owner/ipc-skill');
  assert.deepEqual(plain(main.invoke('skill:list').skills), [added.skill]);
  const storage = JSON.parse(fs.readFileSync(path.join(main.userData, 'project-wheel', 'skills.json'), 'utf8'));
  assert.deepEqual(storage, [added.skill]);

  assert.deepEqual(customSkillIds(main.invoke('index:read')), [added.skill.id]);
  assert.deepEqual(customSkillIds(main.invoke('index:scan', { roots: [project], maxDepth: 3 })), [added.skill.id]);
  assert.deepEqual(customSkillIds(main.invoke('index:autodiscover', { home: root })), [added.skill.id]);
  for (const query of ['github:owner/ipc-skill', 'IPC 持久化', 'github.com', 'ipc-persistence-topic', 'GitHub 技能']) {
    const found = main.invoke('index:search', query).skills.map((skill) => skill.id);
    assert.equal(found.includes(added.skill.id), true, `metadata query should match: ${query}`);
  }

  const reloaded = await loadMain({ root });
  assert.deepEqual(plain(reloaded.invoke('skill:list').skills), [added.skill]);
});

test('GitHub skill removal updates persisted skills and all merged index views', async (t) => {
  const root = fixture(t);
  const project = makeProject(path.join(root, 'projects'), 'remove-project');
  const main = await loadMain({ root });
  const added = main.invoke('skill:add-github', githubRepo).skill;

  const removed = main.invoke('skill:remove', added.id);
  assert.equal(removed.ok, true);
  assert.equal(removed.removed, true);
  assert.deepEqual(plain(main.invoke('skill:list').skills), []);
  assert.deepEqual(customSkillIds(main.invoke('index:read')), []);
  assert.deepEqual(customSkillIds(main.invoke('index:scan', { roots: [project], maxDepth: 3 })), []);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(main.userData, 'project-wheel', 'skills.json'), 'utf8')), []);
  assert.equal(main.invoke('skill:remove', added.id).removed, false);
});

test('GitHub skill IPC rejects untrusted senders and non-GitHub repositories', async (t) => {
  const root = fixture(t);
  const main = await loadMain({ root });
  const handler = main.handlers.get('skill:add-github');
  assert.equal(typeof handler, 'function');
  assert.throws(() => handler({ senderFrame: {}, sender: { mainFrame: {} } }, githubRepo), /非应用主页面/);
  assert.throws(() => main.invoke('skill:add-github', { ...githubRepo, url: 'https://evil.example/repo' }), /GitHub/);
  assert.deepEqual(plain(main.invoke('skill:list').skills), []);
});
