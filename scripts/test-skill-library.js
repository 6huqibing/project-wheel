'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const library = require('../lib/skill-library');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-skill-library-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const repo = {
  id: 'owner/project-wheel',
  name: 'owner/project-wheel',
  fullName: 'owner/project-wheel',
  description: '项目轮盘技能引用',
  url: 'https://github.com/owner/project-wheel',
  homepage: 'https://example.com',
  stars: 42,
  forks: 7,
  language: 'JavaScript',
  topics: ['electron', 'productivity']
};

test('GitHub skills persist and merge without duplicate ids', (t) => {
  const dir = fixture(t);
  const added = library.addGitHubSkill(dir, repo);
  assert.equal(added.id, 'github:owner/project-wheel');
  assert.equal(added.kind, 'skill');
  assert.equal(added.source, 'GitHub 技能');
  assert.deepEqual(library.loadSkills(dir), [added]);
  const index = { skills: [{ id: 'local-skill', name: 'local' }] };
  assert.deepEqual(library.mergeSkills(index, dir).skills.map((skill) => skill.id),
    ['local-skill', 'github:owner/project-wheel']);
  assert.deepEqual(library.mergeSkills({ skills: [added, added] }, dir).skills, [added]);
});

test('GitHub skill input is bounded and only repository URLs are accepted', (t) => {
  const dir = fixture(t);
  assert.throws(() => library.addGitHubSkill(dir, { ...repo, url: 'https://evil.example/repo' }), /GitHub/);
  assert.throws(() => library.addGitHubSkill(dir, { ...repo, description: 'x'.repeat(5000) }), /描述/);
  const added = library.addGitHubSkill(dir, { ...repo, topics: ['a'.repeat(200)] });
  assert.equal(added.description.length <= 500, true);
  assert.equal(added.topics[0].length <= 40, true);
});

test('skills can be removed and corrupt storage fails closed', (t) => {
  const dir = fixture(t);
  const added = library.addGitHubSkill(dir, repo);
  assert.equal(library.removeSkill(dir, added.id), true);
  assert.deepEqual(library.loadSkills(dir), []);
  fs.writeFileSync(path.join(dir, 'skills.json'), '{broken');
  assert.deepEqual(library.loadSkills(dir), []);
});

test('custom skills override stale merged copies and removed skills stay removed', (t) => {
  const dir = fixture(t);
  const added = library.addGitHubSkill(dir, repo);
  const stale = { ...added, description: '旧描述' };
  assert.equal(library.mergeSkills({ skills: [stale] }, dir).skills[0].description, added.description);

  const merged = library.mergeSkills({ skills: [stale] }, dir);
  assert.equal(library.removeSkill(dir, added.id), true);
  assert.deepEqual(library.mergeSkills(merged, dir).skills, []);
});

test('preload authorizes and forwards all GitHub skill channels', async () => {
  const calls = [];
  let api;
  const electron = {
    contextBridge: { exposeInMainWorld(name, value) { if (name === 'wheelAPI') api = value; } },
    ipcRenderer: { invoke(channel, args) { calls.push({ channel, args }); return Promise.resolve({ ok: true }); } }
  };
  const vm = require('node:vm');
  const file = path.resolve(__dirname, '..', 'preload.js');
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    require(id) { assert.equal(id, 'electron'); return electron; }
  }, { filename: file });

  await api.invoke('skill:add-github', repo);
  await api.invoke('skill:remove', 'github:owner/project-wheel');
  await api.invoke('skill:list');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    { channel: 'skill:add-github', args: repo },
    { channel: 'skill:remove', args: 'github:owner/project-wheel' },
    { channel: 'skill:list' }
  ]);
});
