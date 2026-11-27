'use strict';
/**
 * 索引持久化与本地检索。
 * 写操作只允许发生在 app.getPath('userData')，绝不触碰用户项目目录。
 * engine 枚举为契约值：只报告「实际生效」的级别，不把探测到但未启用的能力写成已启用。
 */
const fs = require('node:fs');
const path = require('node:path');

const ENGINE = Object.freeze({
  SQLITE_FTS5: 'sqlite-fts5',
  SQLJS: 'sqljs',
  JSON_MEMORY: 'json-memory'
});
const ERRORS = Object.freeze({
  INDEX_NOT_BUILT: 'INDEX_NOT_BUILT',
  INDEX_CORRUPT: 'INDEX_CORRUPT',
  INDEX_STALE: 'INDEX_STALE',
  QUERY_UNSUPPORTED: 'QUERY_UNSUPPORTED'
});

const ENGINE_LABEL = {
  'sqlite-fts5': 'SQLite FTS5',
  'sqljs': 'sql.js（FTS5 编译状态未实测）',
  'json-memory': 'JSON 内存加权检索'
};

const INDEX_NAME = 'index.json';

function probeSqlite() {
  try {
    const mod = require('node:sqlite');
    return {
      available: !!(mod && mod.DatabaseSync),
      node: process.versions.node,
      reason: mod && mod.DatabaseSync ? '' : 'DatabaseSync 不可用'
    };
  } catch (e) {
    return { available: false, node: process.versions.node, reason: e.code || e.message };
  }
}

/** 三级降级链定义：MVP 只启用第 3 级；前两级保留探测，不谎报启用。 */
function resolveEngine() {
  const probe = probeSqlite();
  return {
    engine: ENGINE.JSON_MEMORY,
    label: ENGINE_LABEL[ENGINE.JSON_MEMORY],
    chain: [ENGINE.SQLITE_FTS5, ENGINE.SQLJS, ENGINE.JSON_MEMORY],
    sqliteProbe: probe,
    note: 'MVP 实际生效第 3 级；node:sqlite 探测结果仅用于展示，未启用 FTS5'
  };
}

function emptyIndex() {
  return {
    version: 1, scannedAt: null, roots: [], projects: [], skills: [], edges: [],
    stats: {}, engine: resolveEngine()
  };
}

function loadIndex(dataDir) {
  const file = path.join(dataDir, INDEX_NAME);
  if (!fs.existsSync(file)) return emptyIndex();
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) {
    // 损坏即大声失败：哪一级 / 期望什么 / 实际什么，不自动降级换 engine
    throw Object.assign(new Error(
      `INDEX_CORRUPT：哪一级=json-memory 持久化层；期望=可解析的 index.json；实际=${e.message}`
    ), { code: ERRORS.INDEX_CORRUPT });
  }
  if (!raw || !Array.isArray(raw.projects) || !Array.isArray(raw.skills)) {
    throw Object.assign(new Error(
      'INDEX_CORRUPT：哪一级=json-memory 持久化层；期望=projects/skills 数组；实际=结构缺失'
    ), { code: ERRORS.INDEX_CORRUPT });
  }
  raw.engine = resolveEngine();
  return raw;
}

function saveIndex(dataDir, index) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, INDEX_NAME);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(index, null, 2), 'utf8');
  fs.renameSync(tmp, file);
  return file;
}

function tokenize(query) {
  const s = String(query || '').toLowerCase().trim();
  const out = (s.match(/[a-z0-9_.-]{2,}/g) || []).slice();
  for (const seg of s.match(/[\u4e00-\u9fa5]+/g) || []) {
    if (seg.length === 1) out.push(seg);
    for (let i = 0; i < seg.length - 1; i++) out.push(seg.slice(i, i + 2));
  }
  return [...new Set(out)];
}

function countHits(text, tokens) {
  const t = String(text || '').toLowerCase();
  return tokens.reduce((n, token) => n + (t.includes(token) ? 1 : 0), 0);
}

/**
 * 本地检索：多字段加权 + 中文 2-gram。零网络、零模型、零向量库。
 * 支持「哪个项目用了 X」类反查：命中 skill 名时回传该 skill 的引用项目。
 */
function search(index, query) {
  const tokens = tokenize(query);
  const nameById = Object.fromEntries(index.skills.map((s) => [s.id, s.name]));
  if (!tokens.length) {
    return { mode: 'all', projects: index.projects, skills: index.skills, reverse: null, query };
  }

  const projects = index.projects.map((p) => {
    const body = [p.techStack.join(' '), p.readmeSummary, p.markers.join(' '),
      p.topTree.join(' '), p.skillIds.map((id) => nameById[id] || '').join(' ')].join(' ');
    return {
      item: p,
      score: countHits(p.name, tokens) * 8 + countHits(p.absPath, tokens) * 3 + countHits(body, tokens) * 2
    };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).map((x) => x.item);

  const skills = index.skills.map((s) => ({
    item: s,
    score: countHits(s.name, tokens) * 8 + countHits(s.description, tokens) * 4 +
      countHits(s.contentSample, tokens) * 2 + countHits(s.absPath, tokens) * 2
  })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).map((x) => x.item);

  let reverse = null;
  const wantsReverse = /用了|引用|哪些项目|反查|used by|where/i.test(query);
  const skill = skills[0] || index.skills.find((s) => countHits(s.name, tokens) > 0);
  if (wantsReverse && skill) {
    const byId = Object.fromEntries(index.projects.map((p) => [p.id, p]));
    const linked = (skill.referencedBy || [])
      .map((id) => byId[id]).filter(Boolean)
      .concat(index.projects.filter((p) => p.skillIds.includes(skill.id) && !(skill.referencedBy || []).includes(p.id)));
    reverse = { skill, projects: [...new Map(linked.map((p) => [p.id, p])).values()] };
  }

  return { mode: 'query', projects, skills, reverse, query };
}

function applyEdgeOverrides(edges, overrides = {}) {
  return edges.filter((e) => overrides[e.id] !== false).map((e) => ({
    ...e, manualOverride: overrides[e.id] === true ? true : e.manualOverride
  }));
}

module.exports = {
  ENGINE, ERRORS, ENGINE_LABEL, INDEX_NAME, probeSqlite, resolveEngine,
  emptyIndex, loadIndex, saveIndex, tokenize, search, applyEdgeOverrides
};
