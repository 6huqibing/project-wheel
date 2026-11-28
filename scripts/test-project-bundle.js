'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { unzipSync, strFromU8 } = require('fflate');
const {
  createProjectBundle, MAX_FILES, MAX_FILE_BYTES, MAX_TOTAL_BYTES
} = require('../lib/project-bundle');

test('fflate MIT license is shipped and disclosed', () => {
  const root = path.resolve(__dirname, '..');
  assert.match(fs.readFileSync(path.join(root, 'LICENSES', 'fflate.txt'), 'utf8'), /MIT License/);
  assert.match(fs.readFileSync(path.join(root, 'NOTICE'), 'utf8'), /fflate/);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(pkg.build.files.includes('LICENSES/**/*'));
});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-project-bundle-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  return file;
}

function record(file, rel = path.relative(projectRoot, file).replace(/\\/g, '/')) {
  const stat = fs.statSync(file);
  return { rel, size: stat.size, sig: `${stat.size}:${Math.round(stat.mtimeMs)}` };
}

let projectRoot;
function makeProject(root, manifest) {
  projectRoot = root;
  write(path.join(root, 'package.json'), JSON.stringify({ name: 'fixture', description: '验证项目源码快照' }));
  const files = manifest || fs.readdirSync(root, { recursive: true })
    .filter((name) => {
      try { return fs.lstatSync(path.join(root, name)).isFile() && name !== 'package.json'; }
      catch { return false; }
    }).map((name) => record(path.join(root, name), name.replace(/\\/g, '/')));
  return {
    id: 'fixture-id', absPath: root, rootReal: fs.realpathSync(root), name: 'fixture',
    description: '验证项目源码快照', techStack: ['Node'], entryFiles: ['src/main.js'],
    fileManifest: [record(path.join(root, 'package.json'), 'package.json'), ...files]
  };
}

function unpack(bundle) {
  return unzipSync(bundle.bytes);
}

function sourceEntries(archive) {
  return Object.keys(archive).filter((name) => name.startsWith('project/'));
}

function uncompressedBytes(archive) {
  return Object.values(archive).reduce((sum, bytes) => sum + bytes.byteLength, 0);
}

function linkDir(target, link) {
  try {
    fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
    return true;
  } catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) return false;
    throw error;
  }
}

test('project bundle unzips with START-HERE and source files', (t) => {
  const root = fixture(t);
  write(path.join(root, 'README.md'), '# Fixture\n');
  write(path.join(root, 'src', 'main.js'), 'console.log("fixture");\n');
  const project = makeProject(root);
  projectRoot = root;

  const bundle = createProjectBundle(project);
  const archive = unpack(bundle);
  const start = strFromU8(archive['START-HERE.md']);

  assert.ok(bundle.bytes instanceof Uint8Array);
  assert.equal(sourceEntries(archive).length, 3);
  assert.equal(strFromU8(archive['project/src/main.js']), 'console.log("fixture");\n');
  assert.match(start, /这是项目源码快照，请先阅读再按需求协作/);
  assert.match(start, /项目名：fixture/);
  assert.match(start, /用途：验证项目源码快照/);
  assert.match(start, /技术栈：Node/);
  assert.ok(start.includes(root));
  assert.match(start, /本地绝对路径仅作参考/);
  assert.match(start, /不要假设本地环境可运行/);
  assert.deepEqual(new Set(bundle.files), new Set(['package.json', 'README.md', 'src/main.js']));
});

test('project bundle omits credential files and secret-like content', (t) => {
  const root = fixture(t);
  write(path.join(root, '.env'), 'TOKEN=super-secret\n');
  write(path.join(root, '.env.example'), 'TOKEN=replace-me\n');
  write(path.join(root, 'service-account.json'), '{"private_key":"-----BEGIN PRIVATE KEY-----"}');
  write(path.join(root, 'safe.json'), '{"name":"safe"}');
  write(path.join(root, 'private-notes.md'), '-----BEGIN RSA PRIVATE KEY-----\nsecret\n-----END RSA PRIVATE KEY-----');
  const project = makeProject(root);
  const bundle = createProjectBundle(project);
  const archive = unpack(bundle);
  assert.deepEqual(sourceEntries(archive).sort(), ['project/.env.example', 'project/package.json', 'project/safe.json']);
  assert.ok(bundle.omittedReasons.sensitive >= 3);
  assert.match(strFromU8(archive['START-HERE.md']), /敏感|凭证/);
});

test('project bundle accepts canonical temp paths through system-linked ancestors', (t) => {
  const base = fixture(t);
  const realRoot = path.join(base, 'real');
  const root = path.join(realRoot, 'project');
  write(path.join(root, 'README.md'), '# Temp project\n');
  const linkedRoot = path.join(base, 'linked');
  assert.equal(linkDir(realRoot, linkedRoot), true);
  const project = makeProject(root);
  project.absPath = path.join(linkedRoot, 'project');
  const bundle = createProjectBundle(project);
  assert.deepEqual(bundle.files.sort(), ['README.md', 'package.json']);
});

test('project bundle rejects a stale manifest before creating bytes', (t) => {
  const root = fixture(t);
  const file = write(path.join(root, 'main.js'), 'original\n');
  const project = makeProject(root, [record(file, 'main.js')]);
  write(file, 'changed\n');

  assert.throws(() => createProjectBundle(project), (error) => error.code === 'INDEX_STALE');
});

test('project bundle rejects traversal records instead of reading outside files', (t) => {
  const base = fixture(t);
  const root = path.join(base, 'project');
  fs.mkdirSync(root);
  const outside = write(path.join(base, 'outside.txt'), 'OUTSIDE_SECRET');
  write(path.join(root, 'package.json'), '{"name":"fixture"}');
  const project = makeProject(root, [record(outside, '../outside.txt')]);

  assert.throws(() => createProjectBundle(project), (error) => error.code === 'INDEX_STALE');
});

test('project bundle rejects a junction record that escapes rootReal', (t) => {
  const base = fixture(t);
  const root = path.join(base, 'project');
  const outside = path.join(base, 'outside');
  const secret = write(path.join(outside, 'secret.txt'), 'JUNCTION_SECRET');
  fs.mkdirSync(root);
  write(path.join(root, 'package.json'), '{"name":"fixture"}');
  assert.equal(linkDir(outside, path.join(root, 'linked')), true);
  const project = makeProject(root, [record(secret, 'linked/secret.txt')]);

  assert.throws(() => createProjectBundle(project), (error) => error.code === 'INDEX_STALE');
});

test('project bundle rejects an in-root junction even when its target stays inside', (t) => {
  const root = fixture(t);
  write(path.join(root, 'real', 'inside.txt'), 'inside');
  write(path.join(root, 'package.json'), '{"name":"fixture"}');
  assert.equal(linkDir(path.join(root, 'real'), path.join(root, 'linked')), true);
  const file = path.join(root, 'linked', 'inside.txt');
  const project = makeProject(root, [record(file, 'linked/inside.txt')]);

  assert.throws(() => createProjectBundle(project), (error) => error.code === 'BUNDLE_BOUNDARY');
});

test('project bundle rejects a file symlink without following it', (t) => {
  const root = fixture(t);
  const target = write(path.join(root, 'target.txt'), 'safe');
  write(path.join(root, 'package.json'), '{"name":"fixture"}');
  const link = path.join(root, 'linked.txt');
  try { fs.symlinkSync(target, link, 'file'); }
  catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) return t.skip('file symlinks are unavailable');
    throw error;
  }
  const project = makeProject(root, [record(link, 'linked.txt')]);

  assert.throws(() => createProjectBundle(project), (error) => error.code === 'INDEX_STALE');
});

test('project bundle omits files over the 256 KiB per-file limit', (t) => {
  const root = fixture(t);
  const large = write(path.join(root, 'large.md'), 'x'.repeat(MAX_FILE_BYTES + 1));
  const small = write(path.join(root, 'small.txt'), 'small');
  const project = makeProject(root, [record(large, 'large.md'), record(small, 'small.txt')]);

  const bundle = createProjectBundle(project);
  const archive = unpack(bundle);

  assert.equal(archive['project/large.md'], undefined);
  assert.equal(strFromU8(archive['project/small.txt']), 'small');
  assert.equal(bundle.files.includes('large.md'), false);
  assert.ok(bundle.omittedFiles >= 1);
});

test('project bundle reads at most 200 manifest files', (t) => {
  const root = fixture(t);
  const manifest = [];
  for (let i = 0; i < MAX_FILES + 2; i++) {
    const rel = `file-${String(i).padStart(3, '0')}.txt`;
    manifest.push(record(write(path.join(root, rel), String(i)), rel));
  }
  const project = makeProject(root, manifest);

  const bundle = createProjectBundle(project);
  const archive = unpack(bundle);

  assert.equal(bundle.files.length, MAX_FILES);
  assert.equal(sourceEntries(archive).length, MAX_FILES);
  assert.equal(new Set(bundle.files).size, MAX_FILES);
  assert.ok(bundle.omittedFiles >= 2);
});

test('project bundle keeps total uncompressed ZIP content within 20 MiB', (t) => {
  const root = fixture(t);
  const manifest = [];
  for (let i = 0; i < 80; i++) {
    const rel = `part-${String(i).padStart(2, '0')}.txt`;
    manifest.push(record(write(path.join(root, rel), 'x'.repeat(MAX_FILE_BYTES)), rel));
  }
  manifest.push(record(write(path.join(root, 'overflow.txt'), 'x'.repeat(MAX_FILE_BYTES)), 'overflow.txt'));
  const project = makeProject(root, manifest);

  const bundle = createProjectBundle(project);
  const archive = unpack(bundle);

  assert.ok(uncompressedBytes(archive) <= MAX_TOTAL_BYTES, `actual=${uncompressedBytes(archive)}`);
  assert.equal(sourceEntries(archive).length, 80);
  assert.ok(bundle.omittedFiles >= 1);
  assert.ok(bundle.totalBytes <= MAX_TOTAL_BYTES);
});

test('preload authorizes and forwards project:export', () => {
  const calls = [];
  let api;
  const electron = {
    contextBridge: { exposeInMainWorld(name, value) { if (name === 'wheelAPI') api = value; } },
    ipcRenderer: { invoke(channel, args) { calls.push({ channel, args }); return Promise.resolve('forwarded'); } }
  };
  const file = path.resolve(__dirname, '..', 'preload.js');
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    require(id) { assert.equal(id, 'electron'); return electron; }
  }, { filename: file });

  return api.invoke('project:export', { projectId: 'fixture-id' }).then((result) => {
    assert.equal(result, 'forwarded');
    assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
      { channel: 'project:export', args: { projectId: 'fixture-id' } }
    ]);
  });
});
