'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');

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
    shell: {},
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

test('main clipboard fallback uses the safe drag reader instead of readFileSync', async (t) => {
  const root = fixture(t);
  const project = makeProject(path.join(root, 'projects'), 'safe-project');
  const skillDir = path.join(project, 'skills', 'review');
  const manifest = writeFile(path.join(skillDir, 'SKILL.md'), 'MAIN_SAFE_SKILL_TEXT');
  const fsImpl = {
    ...fs,
    readFileSync(file, ...args) {
      if (file === manifest) throw new Error('unsafe direct read must not be used');
      return fs.readFileSync(file, ...args);
    }
  };
  const main = await loadMain({ root, fsImpl });
  const scanned = main.invoke('index:scan', { roots: [project] });
  assert.equal(scanned.ok, true);
  assert.equal(scanned.index.skills[0].rootReal, fs.realpathSync(project));
  const policy = require('../lib/ipc-policy');
  const trustedFrame = { url: pathToFileURL(path.join(ROOT, 'app', 'index.html')).href };
  assert.equal(policy.isTrustedSender({ senderFrame: trustedFrame, sender: { mainFrame: trustedFrame } }), true);
  assert.equal(policy.isTrustedSender(main.event), true);
  assert.equal(policy.isAllowedDragPath(manifest, new Map(), scanned.index), true);
  assert.equal(policy.readAllowedDragText(manifest, new Map(), scanned.index), 'MAIN_SAFE_SKILL_TEXT');

  assert.equal(main.events.get('drag:start').length, 1);
  main.emit('drag:start', manifest);

  assert.deepEqual(main.clipboardWrites, ['MAIN_SAFE_SKILL_TEXT'], JSON.stringify(main.messages));
  assert.equal(main.messages.some((entry) => entry.channel === 'native-drag' && entry.payload.file === manifest), true);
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

test('top dock uses a compact 220 pixel content height', async (t) => {
  const root = fixture(t);
  const main = await loadMain({ root });

  const result = main.invoke('window:set-dock', 'top');

  assert.equal(result.dock, 'top');
  assert.deepEqual(main.windows[0].contentSize, { width: 1120, height: 220 });
});
