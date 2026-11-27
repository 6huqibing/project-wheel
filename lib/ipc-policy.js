'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { readText } = require('./scanner');

const ENTRY_URL = pathToFileURL(path.join(__dirname, '..', 'app', 'index.html')).href;
const ENUMS = Object.freeze({
  fmt: ['brief', 'standard', 'full'],
  theme: ['light', 'deep-blue'],
  viewMode: ['mini', 'full'],
  dock: ['top', 'right'],
  drawer: ['collapsed', 'expanded']
});
const BOOLEAN_FIELDS = Object.freeze([
  'alwaysOnTop', 'autoPaste', 'githubEnabled', 'clipboardFallback', 'autoDiscoverDone'
]);
const FIELDS = new Set([...Object.keys(ENUMS), ...BOOLEAN_FIELDS,
  'schemaVersion', 'roots', 'maxDepth']);

function isTrustedSender(event) {
  const frame = event && event.senderFrame;
  const main = event && event.sender && event.sender.mainFrame;
  return !!frame && frame === main && frame.url === ENTRY_URL;
}

function validateConfigPatch(patch, current) {
  if (patch === undefined || patch === null) return { ...current };
  if (typeof patch !== 'object' || Array.isArray(patch)) throw new Error('配置必须是对象');
  for (const [key, value] of Object.entries(patch)) {
    if (!FIELDS.has(key)) throw new Error(`不支持的配置字段：${key}`);
    if (ENUMS[key] && !ENUMS[key].includes(value)) {
      throw new Error(`非法配置 ${key}=${String(value)}，允许值：${ENUMS[key].join(' | ')}`);
    }
    if (BOOLEAN_FIELDS.includes(key) && typeof value !== 'boolean') {
      throw new Error(`配置 ${key} 必须是布尔值`);
    }
    if (key === 'schemaVersion' && value !== 2) throw new Error('不支持的配置版本');
    if (key === 'maxDepth' && (!Number.isInteger(value) || value < 1 || value > 8)) {
      throw new Error('扫描深度必须是 1–8 的整数');
    }
    if (key === 'roots' && (!Array.isArray(value) || value.some((root) =>
      typeof root !== 'string' || !root.trim() || !path.isAbsolute(root)))) {
      throw new Error('扫描根目录必须是由绝对路径组成的数组');
    }
  }
  return { ...current, ...patch };
}

function samePath(a, b) {
  const normalize = (value) => path.resolve(String(value)).replace(/[\\/]+$/, '');
  const left = normalize(a), right = normalize(b);
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

function insideRoot(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
}

function allowedTempPath(file, registry) {
  for (const [registered, expiresAt] of registry || []) {
    if (expiresAt <= Date.now() || !samePath(file, registered)) continue;
    try {
      const st = fs.lstatSync(file);
      if (st.isSymbolicLink() || !st.isFile() || !samePath(fs.realpathSync(file), file)) return false;
      return true;
    } catch { return false; }
  }
  return false;
}

function allowedSkillPath(file, skill) {
  if (!skill || !skill.manifestPath || !samePath(file, skill.manifestPath) ||
    typeof skill.rootReal !== 'string' || !path.isAbsolute(skill.rootReal) ||
    typeof skill.absPath !== 'string' || !path.isAbsolute(skill.absPath)) return false;
  try {
    const rootStat = fs.lstatSync(skill.rootReal);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory() ||
      !samePath(fs.realpathSync(skill.rootReal), skill.rootReal)) return false;
    const skillStat = fs.lstatSync(skill.absPath);
    if (skillStat.isSymbolicLink() || (!skillStat.isDirectory() && !skillStat.isFile())) return false;
    const skillReal = fs.realpathSync(skill.absPath);
    if (!insideRoot(skill.rootReal, skillReal)) return false;
    const manifestStat = fs.lstatSync(file);
    if (manifestStat.isSymbolicLink() || !manifestStat.isFile()) return false;
    const manifestReal = fs.realpathSync(file);
    if (!insideRoot(skill.rootReal, manifestReal)) return false;
    // 目录型技能的 SKILL.md 必须仍位于索引技能目录内；AGENTS.md/CLAUDE.md 则与 absPath 同文件。
    if (skillStat.isDirectory()) return insideRoot(skillReal, manifestReal);
    return samePath(skillReal, manifestReal);
  } catch { return false; }
}

function allowedDragBoundary(file, registry, index) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return null;
  if (allowedTempPath(file, registry)) {
    const root = path.resolve(path.dirname(file));
    return { root, expectedRealRoot: root };
  }
  const skill = ((index && index.skills) || []).find((entry) => allowedSkillPath(file, entry));
  return skill ? { root: skill.rootReal, expectedRealRoot: skill.rootReal } : null;
}

function isAllowedDragPath(file, registry, index) {
  return !!allowedDragBoundary(file, registry, index);
}

/** 策略校验与读取共用固定真实边界；readText 还会复核打开句柄，禁止验证后裸 readFileSync。 */
function readAllowedDragText(file, registry, index) {
  const boundary = allowedDragBoundary(file, registry, index);
  if (!boundary) return '';
  return readText(file, 1024 * 1024, boundary.root, boundary.expectedRealRoot, 1024 * 1024);
}

function isIndexedPath(target, index, collection) {
  if (typeof target !== 'string' || !path.isAbsolute(target)) return false;
  return ((index && index[collection]) || []).some((item) =>
    item.absPath && samePath(target, item.absPath));
}

function isGitHubRepositoryUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'github.com' && !url.port &&
      !url.username && !url.password && !url.search && !url.hash &&
      /^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/.test(url.pathname);
  } catch { return false; }
}

module.exports = { isTrustedSender, validateConfigPatch, isAllowedDragPath, readAllowedDragText,
  isIndexedPath, isGitHubRepositoryUrl };
