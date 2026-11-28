'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const scanner = require('../lib/scanner');
const payload = require('../lib/payload');
const discover = require('../lib/discover');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-scanner-security-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

function linkDir(target, link) {
  fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
}

function record(file, rel = path.basename(file)) {
  const st = fs.statSync(file);
  return { rel, size: st.size, sig: `${st.size}:${Math.round(st.mtimeMs)}` };
}

function project(root, fileManifest = []) {
  return {
    absPath: root,
    rootReal: fs.realpathSync(root),
    name: path.basename(root),
    description: '扫描安全合成项目',
    techStack: [],
    entryFiles: [],
    topTree: [],
    readmeSummary: '',
    markers: [],
    fileManifest
  };
}

test('readText 可读取根目录内的普通文件', (t) => {
  const root = fixture(t);
  const file = write(path.join(root, 'safe.txt'), 'safe content');
  assert.equal(scanner.readText(file, 100, root), 'safe content');
});

test('readText 拒绝根目录外的真实路径', (t) => {
  const base = fixture(t);
  const root = path.join(base, 'root');
  const outside = write(path.join(base, 'outside.txt'), 'outside secret');
  fs.mkdirSync(root);
  assert.equal(scanner.readText(outside, 100, root), '');
});

test('readText 拒绝文件符号链接', (t) => {
  const base = fixture(t);
  const root = path.join(base, 'root');
  const outside = write(path.join(base, 'outside.txt'), 'linked secret');
  const link = path.join(root, 'linked.txt');
  fs.mkdirSync(root);
  try {
    fs.symlinkSync(outside, link, 'file');
  } catch (error) {
    if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes(error.code)) {
      t.skip('Windows 文件符号链接无权限；junction 子用例仍运行');
      return;
    }
    throw error;
  }
  assert.equal(scanner.readText(link, 100, root), '');
});

test('readText 拒绝通过目录 junction 越界', (t) => {
  const base = fixture(t);
  const root = path.join(base, 'root');
  const outside = path.join(base, 'outside');
  const file = write(path.join(outside, 'secret.txt'), 'junction secret');
  fs.mkdirSync(root);
  linkDir(outside, path.join(root, 'linked'));
  assert.equal(scanner.readText(path.join(root, 'linked', 'secret.txt'), 100, root), '');
  assert.equal(fs.readFileSync(file, 'utf8'), 'junction secret');
});

test('scanRoots 拒绝符号链接根目录', (t) => {
  const base = fixture(t);
  const outside = path.join(base, 'outside-project');
  write(path.join(outside, 'package.json'), '{"name":"outside"}');
  const rootLink = path.join(base, 'root-link');
  linkDir(outside, rootLink);
  const result = scanner.scanRoots([rootLink]);
  assert.deepEqual(result.projects, []);
  assert.deepEqual(result.skills, []);
});

test('Dirent 中的链接名称不产生项目标记分', (t) => {
  const root = fixture(t);
  const target = path.join(root, 'marker-target');
  fs.mkdirSync(target);
  linkDir(target, path.join(root, 'package.json'));
  const result = scanner.scanRoots([root]);
  assert.deepEqual(result.projects, []);
});

test('scanner 不通过链接祖先目录读取 skill', (t) => {
  const base = fixture(t);
  const root = path.join(base, 'project');
  const outside = path.join(base, 'outside-skills');
  write(path.join(root, 'package.json'), '{"name":"safe-project"}');
  write(path.join(outside, 'skills', 'leak', 'SKILL.md'),
    '---\nname: leak\ndescription: TOP_SECRET_SKILL\n---\n');
  linkDir(outside, path.join(root, '.claude'));
  const result = scanner.scanRoots([root]);
  assert.equal(result.projects.length, 1);
  assert.equal(result.skills.some((skill) => skill.contentSample.includes('TOP_SECRET_SKILL')), false);
  assert.equal(result.skills.some((skill) => skill.name === 'leak'), false);
});

test('discover 不跟随候选父目录 junction', (t) => {
  const base = fixture(t);
  const home = path.join(base, 'home');
  const outside = path.join(base, 'outside-projects');
  write(path.join(outside, 'package.json'), '{"name":"outside-parent"}');
  write(path.join(outside, 'child', 'package.json'), '{"name":"outside-child"}');
  fs.mkdirSync(home);
  const parentLink = path.join(home, 'Projects');
  linkDir(outside, parentLink);
  const result = discover.discoverRoots({ home });
  assert.deepEqual(result.roots, []);
  assert.equal(result.stats.parentsChecked, 0);
  assert.equal(discover.looksLikeProject(parentLink), null);
});

test('扫描索引为项目和技能持久化固定 rootReal', (t) => {
  const root = fixture(t);
  write(path.join(root, 'package.json'), '{"name":"fixed-root"}');
  write(path.join(root, 'skills', 'review', 'SKILL.md'), '---\nname: review\n---\n');
  const result = scanner.scanRoots([root]);
  assert.equal(result.projects.length, 1);
  assert.equal(result.skills.length, 1);
  assert.equal(result.projects[0].rootReal, fs.realpathSync(root));
  assert.equal(result.skills[0].rootReal, fs.realpathSync(root));
});

test('readText 使用索引 rootReal 拒绝被 junction 替换的项目根', (t) => {
  const base = fixture(t);
  const root = path.join(base, 'root');
  write(path.join(root, 'safe.txt'), 'original');
  const rootReal = fs.realpathSync(root);
  const outside = path.join(base, 'outside');
  write(path.join(outside, 'safe.txt'), 'REPLACED_ROOT_SECRET');
  fs.renameSync(root, path.join(base, 'root-original'));
  linkDir(outside, root);
  assert.equal(scanner.readText(path.join(root, 'safe.txt'), 100, root, rootReal), '');
});

test('readText 使用索引 rootReal 拒绝祖先 junction 改指向外部目录', (t) => {
  const base = fixture(t);
  const root = path.join(base, 'root');
  write(path.join(root, 'safe.txt'), 'original');
  const rootReal = fs.realpathSync(root);
  const access = path.join(base, 'access');
  linkDir(root, access);
  const outside = path.join(base, 'outside');
  write(path.join(outside, 'safe.txt'), 'REPLACED_ANCESTOR_SECRET');
  fs.unlinkSync(access);
  linkDir(outside, access);
  assert.equal(scanner.readText(path.join(access, 'safe.txt'), 100, access, rootReal), '');
});

test('scanRoots 在根目录枚举后替换为 junction 时拒绝遍历', (t) => {
  const base = fixture(t);
  const root = path.join(base, 'root');
  write(path.join(root, 'package.json'), '{"name":"original"}');
  const outside = path.join(base, 'outside');
  write(path.join(outside, 'package.json'), '{"name":"outside"}');
  write(path.join(outside, 'SKILL.md'), 'ROOT_ENUM_RACE_SECRET');
  const originalReaddir = fs.readdirSync;
  let raced = false;
  fs.readdirSync = function (dir, ...args) {
    const entries = originalReaddir.call(this, dir, ...args);
    if (!raced && dir === root) {
      raced = true;
      fs.renameSync(root, path.join(base, 'root-original'));
      linkDir(outside, root);
    }
    return entries;
  };
  try {
    const result = scanner.scanRoots([root]);
    assert.equal(raced, true, 'the root race must be exercised');
    assert.deepEqual(result.projects, []);
    assert.deepEqual(result.skills, []);
  } finally {
    fs.readdirSync = originalReaddir;
  }
});

test('scanRoots 在子目录枚举后、入栈前被 junction 替换时拒绝遍历', (t) => {
  const base = fixture(t);
  const root = path.join(base, 'root');
  const child = path.join(root, 'child');
  write(path.join(child, 'package.json'), '{"name":"original-child"}');
  const outside = path.join(base, 'outside');
  write(path.join(outside, 'package.json'), '{"name":"outside-child"}');
  write(path.join(outside, 'SKILL.md'), 'CHILD_ENUM_RACE_SECRET');
  const originalReaddir = fs.readdirSync;
  let raced = false;
  fs.readdirSync = function (dir, ...args) {
    const entries = originalReaddir.call(this, dir, ...args);
    if (!raced && dir === root) {
      raced = true;
      fs.renameSync(child, path.join(root, 'child-original'));
      linkDir(outside, child);
    }
    return entries;
  };
  try {
    const result = scanner.scanRoots([root]);
    assert.equal(raced, true, 'the child race must be exercised');
    assert.deepEqual(result.projects, []);
    assert.deepEqual(result.skills, []);
  } finally {
    fs.readdirSync = originalReaddir;
  }
});

test('buildManifest 使用固定 rootReal 拒绝越界目录', (t) => {
  const base = fixture(t);
  const root = path.join(base, 'root');
  write(path.join(root, 'safe.txt'), 'safe');
  const rootReal = fs.realpathSync(root);
  const outside = path.join(base, 'outside');
  write(path.join(outside, 'secret.txt'), 'MANIFEST_JUNCTION_SECRET');
  linkDir(outside, path.join(root, 'linked'));
  assert.deepEqual(scanner.buildManifest(root, rootReal).map((entry) => entry.rel), ['safe.txt']);
});

test('validateManifest 对缺少 rootReal 的旧索引失败关闭', (t) => {
  const root = fixture(t);
  const file = write(path.join(root, 'safe.txt'), 'safe');
  const p = project(root, [record(file, 'safe.txt')]);
  delete p.rootReal;
  const result = payload.validateManifest(p);
  assert.equal(result.stale, true);
  assert.match(result.reason, /rootReal/);
  assert.match(result.reason, /重建索引/);
});

test('validateManifest 拒绝被 junction 替换的项目根并要求重建', (t) => {
  const base = fixture(t);
  const root = path.join(base, 'root');
  const file = write(path.join(root, 'safe.txt'), 'safe');
  const p = project(root, [record(file, 'safe.txt')]);
  const outside = path.join(base, 'outside');
  write(path.join(outside, 'safe.txt'), 'VALIDATION_ROOT_SECRET');
  fs.renameSync(root, path.join(base, 'root-original'));
  linkDir(outside, root);
  const result = payload.validateManifest(p);
  assert.equal(result.stale, true);
  assert.match(result.reason, /边界/);
  assert.match(result.reason, /重建索引/);
  const rendered = payload.renderPayload(p, 2, payload.collectFiles(p, 2));
  assert.equal(rendered.text.includes('VALIDATION_ROOT_SECRET'), false);
});

test('collectFiles 拒绝遍历与绝对相对路径', (t) => {
  const base = fixture(t);
  const root = path.join(base, 'root');
  fs.mkdirSync(root);
  const outside = path.join(base, 'outside.txt');
  const manifest = [
    { rel: 'safe.md', size: 1, sig: '1:1' },
    { rel: '../outside.txt', size: 1, sig: '1:1' },
    { rel: 'nested/../../outside.txt', size: 1, sig: '1:1' },
    { rel: '..\\outside.txt', size: 1, sig: '1:1' },
    { rel: outside, size: 1, sig: '1:1' },
    { rel: 'C:\\outside.txt', size: 1, sig: '1:1' }
  ];
  assert.deepEqual(payload.collectFiles(project(root, manifest), 3).map((f) => f.rel), ['safe.md']);
});

test('validateManifest 拒绝根目录外遍历记录', (t) => {
  const base = fixture(t);
  const root = path.join(base, 'root');
  const outside = write(path.join(base, 'outside.txt'), 'outside');
  fs.mkdirSync(root);
  const result = payload.validateManifest(project(root, [record(outside, '../outside.txt')]));
  assert.equal(result.stale, true);
  assert.match(result.reason, /边界/);
});

test('validateManifest 拒绝通过 junction 越界的记录', (t) => {
  const base = fixture(t);
  const root = path.join(base, 'root');
  const outside = path.join(base, 'outside');
  const file = write(path.join(outside, 'secret.txt'), 'junction manifest');
  fs.mkdirSync(root);
  linkDir(outside, path.join(root, 'linked'));
  const result = payload.validateManifest(project(root, [record(file, 'linked/secret.txt')]));
  assert.equal(result.stale, true);
  assert.match(result.reason, /边界/);
});

test('buildManifest excludes credentials and secret-like content', (t) => {
  const root = fixture(t);
  write(path.join(root, '.env'), 'TOKEN=super-secret\n');
  write(path.join(root, '.env.example'), 'TOKEN=replace-me\n');
  write(path.join(root, 'service-account.json'), '{"private_key":"-----BEGIN PRIVATE KEY-----"}');
  write(path.join(root, 'safe.json'), '{"name":"safe"}');
  write(path.join(root, 'private-notes.md'), '-----BEGIN RSA PRIVATE KEY-----\nsecret\n-----END RSA PRIVATE KEY-----');
  const entries = scanner.buildManifest(root, fs.realpathSync(root));
  assert.deepEqual(entries.map((entry) => entry.rel).sort(), ['.env.example', 'safe.json']);
});

test('validateManifest 仍接受根目录内的新鲜记录', (t) => {
  const root = fixture(t);
  const file = write(path.join(root, 'safe.txt'), 'safe');
  assert.deepEqual(payload.validateManifest(project(root, [record(file, 'safe.txt')])), { stale: false });
});

test('renderPayload 即使收到外部路径也不读取根外内容', (t) => {
  const base = fixture(t);
  const root = path.join(base, 'root');
  const outside = write(path.join(base, 'outside.txt'), 'RENDER_OUTSIDE_SECRET');
  fs.mkdirSync(root);
  const result = payload.renderPayload(project(root), 2, [{
    path: outside, rel: 'outside.txt', size: fs.statSync(outside).size, sig: 'unused'
  }]);
  assert.equal(result.text.includes('RENDER_OUTSIDE_SECRET'), false);
  assert.deepEqual(result.loadedFiles, []);
});

test('renderPayload 的 totalChars 等于最终 text.length', (t) => {
  const root = fixture(t);
  write(path.join(root, 'README.md'), '# fixture\n\nsmall body\n');
  const p = project(root);
  p.fileManifest = scanner.buildManifest(root);
  for (const tier of [1, 2, 3]) {
    const result = payload.renderPayload(p, tier, payload.collectFiles(p, tier));
    assert.equal(result.totalChars, result.text.length, `tier ${tier}`);
    assert.equal(result.tokenEstimate, Math.ceil(result.text.length / 4), `tier ${tier}`);
  }
});

test('standard 载荷把 Markdown 封装和页脚计入 20000 上限', (t) => {
  const root = fixture(t);
  const manifest = [];
  for (let i = 0; i < 12; i++) {
    const rel = `file-${String(i).padStart(2, '0')}.md`;
    write(path.join(root, rel), 'x'.repeat(6001));
    manifest.push(record(path.join(root, rel), rel));
  }
  const p = project(root, manifest);
  const result = payload.renderPayload(p, 2, payload.collectFiles(p, 2));
  assert.ok(result.text.length <= 20000, `actual=${result.text.length}`);
  assert.equal(result.totalChars, result.text.length);
});

test('full 载荷把 Markdown 封装和页脚计入 200000 上限', (t) => {
  const root = fixture(t);
  const manifest = [];
  for (let i = 0; i < 200; i++) {
    const rel = `file-${String(i).padStart(3, '0')}.md`;
    write(path.join(root, rel), 'x'.repeat(20001));
    manifest.push(record(path.join(root, rel), rel));
  }
  const p = project(root, manifest);
  const result = payload.renderPayload(p, 3, payload.collectFiles(p, 3));
  assert.ok(result.text.length <= 200000, `actual=${result.text.length}`);
  assert.equal(result.totalChars, result.text.length);
});

test('超长卡片字段也不能突破档位总预算', (t) => {
  const root = fixture(t);
  const p = project(root);
  p.name = '名'.repeat(12000);
  p.description = 'x'.repeat(100000);
  p.topTree = ['y'.repeat(50000)];
  for (const [tier, limit] of [[2, 20000], [3, 200000]]) {
    const result = payload.renderPayload(p, tier, []);
    assert.ok(result.text.length <= limit, `tier=${tier} actual=${result.text.length}`);
    assert.equal(result.totalChars, result.text.length);
  }
});

test('混合截断分别报告单文件与总量原因及省略数量', (t) => {
  const root = fixture(t);
  const sizes = [6500, 5900, 5900, 5900];
  const manifest = sizes.map((size, i) => {
    const rel = `${String.fromCharCode(97 + i)}.md`;
    write(path.join(root, rel), String.fromCharCode(65 + i).repeat(size));
    return record(path.join(root, rel), rel);
  });
  const p = project(root, manifest);
  const result = payload.renderPayload(p, 2, payload.collectFiles(p, 2));
  assert.ok(result.truncated);
  assert.ok(result.omittedFiles >= 1);
  assert.deepEqual(result.truncationDetails, [
    { rel: 'a.md', reasons: ['单文件字符上限 6000'] },
    { rel: 'c.md', reasons: ['总字符上限 20000'] }
  ]);
  assert.match(result.truncatedReason, /单文件字符上限 6000/);
  assert.match(result.truncatedReason, /总字符上限 20000/);
  assert.match(result.text, /单文件字符上限 6000/);
  assert.match(result.text, /总字符上限 20000/);
  assert.equal(result.totalChars, result.text.length);
  assert.ok(result.text.length <= 20000);
});
