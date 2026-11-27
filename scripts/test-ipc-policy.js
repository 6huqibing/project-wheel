'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const policy = require('../lib/ipc-policy');

const ENTRY = path.resolve(__dirname, '..', 'app', 'index.html');
function sender(url, main = true) {
  const frame = { url };
  return { senderFrame: frame, sender: { mainFrame: main ? frame : null } };
}

test('only the app main frame at the local entry can invoke IPC', () => {
  const good = sender(require('node:url').pathToFileURL(ENTRY).href);
  assert.equal(policy.isTrustedSender(good), true);
  assert.equal(policy.isTrustedSender(sender('https://example.com')), false);
  assert.equal(policy.isTrustedSender(sender(good.senderFrame.url, false)), false);
  assert.equal(policy.isTrustedSender({ senderFrame: null }), false);
});

test('config patch accepts supported fields and preserves existing values', () => {
  const current = { fmt: 'brief', roots: ['C:\\work'], alwaysOnTop: true };
  assert.deepEqual(policy.validateConfigPatch({ fmt: 'full', alwaysOnTop: false }, current),
    { fmt: 'full', roots: ['C:\\work'], alwaysOnTop: false });
});

test('config patch rejects unknown fields and invalid values', () => {
  const current = { fmt: 'brief', roots: [], maxDepth: 3, alwaysOnTop: true };
  for (const patch of [
    { shell: true }, { fmt: 'everything' }, { theme: 'neon' }, { dock: 'left' },
    { drawer: 'open' }, { viewMode: 'maximized' }, { roots: 'C:\\work' },
    { roots: [42] }, { maxDepth: 0 }, { maxDepth: 99 }, { alwaysOnTop: 'yes' },
    { clipboardFallback: 1 }, { schemaVersion: 1 }
  ]) assert.throws(() => policy.validateConfigPatch(patch, current));
});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-ipc-policy-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

function linkDir(target, link) {
  fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
}

function skillFixture(t) {
  const base = fixture(t);
  const root = path.join(base, 'project');
  const skillDir = path.join(root, 'skills', 'review');
  const manifest = write(path.join(skillDir, 'SKILL.md'), 'SAFE_SKILL_TEXT');
  write(path.join(root, 'package.json'), '{"name":"safe"}');
  return {
    base, root, skillDir, manifest,
    index: { skills: [{ absPath: skillDir, manifestPath: manifest, rootReal: fs.realpathSync(root) }] }
  };
}

test('drag accepts registered payloads and scanned skill manifests only', (t) => {
  const { root, manifest, index } = skillFixture(t);
  const temp = write(path.join(root, 'card.md'), 'payload');
  const registry = new Map([[temp, Date.now() + 1000]]);
  assert.equal(policy.isAllowedDragPath(temp, registry, index), true);
  assert.equal(policy.isAllowedDragPath(manifest, registry, index), true);
  assert.equal(policy.isAllowedDragPath(path.dirname(manifest), registry, index), false);
  assert.equal(policy.isAllowedDragPath(path.join(root, 'package.json'), registry, index), false);
  assert.equal(policy.isAllowedDragPath(temp, new Map(), index), false);
  assert.equal(policy.readAllowedDragText(temp, registry, index), 'payload');
  assert.equal(policy.readAllowedDragText(manifest, registry, index), 'SAFE_SKILL_TEXT');
});

test('indexed skills without a fixed rootReal fail closed', (t) => {
  const { manifest, index } = skillFixture(t);
  delete index.skills[0].rootReal;
  assert.equal(policy.isAllowedDragPath(manifest, new Map(), index), false);
  assert.equal(policy.readAllowedDragText(manifest, new Map(), index), '');
});

test('a skill ancestor replaced by a junction cannot authorize clipboard reads', (t) => {
  const { base, root, manifest, index } = skillFixture(t);
  const outside = path.join(base, 'outside');
  write(path.join(outside, 'SKILL.md'), 'JUNCTION_SKILL_SECRET');
  fs.renameSync(path.join(root, 'skills'), path.join(root, 'skills-original'));
  linkDir(outside, path.join(root, 'skills'));
  assert.equal(policy.isAllowedDragPath(manifest, new Map(), index), false);
  assert.equal(policy.readAllowedDragText(manifest, new Map(), index), '');
});

test('a project root replaced by a junction cannot authorize clipboard reads', (t) => {
  const { base, root, manifest, index } = skillFixture(t);
  const outside = path.join(base, 'outside');
  write(path.join(outside, 'skills', 'review', 'SKILL.md'), 'JUNCTION_ROOT_SECRET');
  fs.renameSync(root, path.join(base, 'project-original'));
  linkDir(outside, root);
  assert.equal(policy.isAllowedDragPath(manifest, new Map(), index), false);
  assert.equal(policy.readAllowedDragText(manifest, new Map(), index), '');
});

test('safe drag reading rejects a junction swap between validation and open', (t) => {
  const { root, manifest, index } = skillFixture(t);
  const outside = path.join(manifest, '..', '..', '..', '..', 'outside-race');
  write(path.join(outside, 'SKILL.md'), 'OPEN_RACE_SECRET');
  const originalOpen = fs.openSync;
  let swapped = false;
  fs.openSync = function (file, ...args) {
    if (!swapped && file === manifest) {
      swapped = true;
      fs.renameSync(path.join(root, 'skills'), path.join(root, 'skills-original'));
      linkDir(outside, path.join(root, 'skills'));
    }
    return originalOpen.call(this, file, ...args);
  };
  try {
    assert.equal(policy.readAllowedDragText(manifest, new Map(), index), '');
    assert.equal(swapped, true, 'the race must be exercised');
  } finally {
    fs.openSync = originalOpen;
  }
});

test('temporary payload symlinks are rejected by policy and safe reading', (t) => {
  const base = fixture(t);
  const target = write(path.join(base, 'outside.md'), 'TEMP_LINK_SECRET');
  const temp = path.join(base, 'temp', 'card-link.md');
  fs.mkdirSync(path.dirname(temp));
  try { fs.symlinkSync(target, temp, 'file'); } catch (error) {
    if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes(error.code)) {
      return t.skip('Windows 文件符号链接无权限；junction 用例仍运行');
    }
    throw error;
  }
  const registry = new Map([[temp, Date.now() + 1000]]);
  assert.equal(policy.isAllowedDragPath(temp, registry, {}), false);
  assert.equal(policy.readAllowedDragText(temp, registry, {}), '');
});


test('temporary payloads under a replaced junction directory are rejected', (t) => {
  const base = fixture(t);
  const tempRoot = path.join(base, 'temp');
  const temp = write(path.join(tempRoot, 'card.md'), 'safe payload');
  const registry = new Map([[temp, Date.now() + 1000]]);
  const outside = path.join(base, 'outside-temp');
  write(path.join(outside, 'card.md'), 'TEMP_JUNCTION_SECRET');
  fs.renameSync(tempRoot, path.join(base, 'temp-original'));
  linkDir(outside, tempRoot);
  assert.equal(policy.isAllowedDragPath(temp, registry, {}), false);
  assert.equal(policy.readAllowedDragText(temp, registry, {}), '');
});

test('safe clipboard reading supports a full-tier multibyte payload over 512 KiB', (t) => {
  const base = fixture(t);
  const temp = write(path.join(base, 'temp', 'card.md'), '界'.repeat(200000));
  const registry = new Map([[temp, Date.now() + 1000]]);
  assert.ok(fs.statSync(temp).size > 512 * 1024);
  assert.equal(policy.readAllowedDragText(temp, registry, {}) === '界'.repeat(200000), true);
});

test('folder opening is limited to indexed project roots', () => {
  const root = path.resolve('C:/work/app');
  const index = { projects: [{ absPath: root }] };
  assert.equal(policy.isIndexedPath(root, index, 'projects'), true);
  assert.equal(policy.isIndexedPath(path.join(root, 'src'), index, 'projects'), false);
});

test('external opening accepts only HTTPS GitHub repository pages', () => {
  assert.equal(policy.isGitHubRepositoryUrl('https://github.com/owner/project'), true);
  assert.equal(policy.isGitHubRepositoryUrl('https://github.com/owner/project/'), true);
  assert.equal(policy.isGitHubRepositoryUrl('http://github.com/owner/project'), false);
  assert.equal(policy.isGitHubRepositoryUrl('https://github.com.evil.test/owner/project'), false);
  assert.equal(policy.isGitHubRepositoryUrl('https://github.com/login'), false);
  assert.equal(policy.isGitHubRepositoryUrl('https://github.com/owner/project/issues'), false);
  assert.equal(policy.isGitHubRepositoryUrl('not a url'), false);
});
