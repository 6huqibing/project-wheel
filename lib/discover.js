'use strict';
/**
 * 有限范围的本地项目自动发现。
 * 契约：严格只读；只探测用户主目录顶层 + 常见项目父目录的一级子目录；
 * 不递归全盘、不跟随符号链接、不写入/移动/删除/执行任何文件。
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { listDir, markerScore, EXCLUDE } = require('./scanner');

// 常见项目父目录名（只取存在的，逐个列一级子目录）
const CANDIDATE_PARENTS = [
  'WorkBuddy', 'Projects', 'projects', 'Project', 'project',
  'GitHub', 'github', 'repos', 'repo', 'workspace', 'Workspace', 'workspaces',
  'code', 'Code', 'src', 'source', 'dev', 'Dev', 'git', 'Git',
  'Desktop', 'Documents', 'Downloads'
];
const MAX_FOUND = 60;              // 收录上限，避免大目录下爆炸
const MAX_CHILDREN = 120;          // 每个父目录最多检查的一级子目录数

function looksLikeProject(dir) {
  try {
    const st = fs.lstatSync(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) return null;
  } catch { return null; }
  const entries = listDir(dir).filter((e) => !e.isSymbolicLink());
  if (!entries.length) return null;
  const { score, hit } = markerScore(entries.map((e) => e.name));
  return score >= 3 ? { path: dir, markers: hit, score } : null;
}

/**
 * @param {{home?:string}} options home 可注入合成目录用于测试，默认为 os.homedir()
 * @returns {{roots:string[], items:Array, stats:Object, home:string, scope:string}}
 */
function discoverRoots(options = {}) {
  const home = options.home || os.homedir();
  const started = Date.now();
  const items = [];
  const seen = new Set();
  const stats = { parentsChecked: 0, dirsChecked: 0, skipped: 0, writeOps: 0, execOps: 0, errors: 0 };

  function add(hit) {
    const key = hit.path.toLowerCase();
    if (seen.has(key) || items.length >= MAX_FOUND) return;
    seen.add(key);
    items.push(hit);
  }
  function isCandidateParent(name) { return CANDIDATE_PARENTS.includes(name); }
  function skipName(name) {
    return EXCLUDE.has(name) || name.startsWith('.') ||
      name === 'Application Data' || name === 'Local Settings' || name === 'Cookies' ||
      name === 'NetHood' || name === 'PrintHood' || name === 'Recent' || name === 'Templates' ||
      name === 'SendTo' || name === '「开始」菜单';
  }

  // 1) 主目录顶层：目录本身就是项目（父目录留到步骤 2 单独处理）
  for (const e of listDir(home)) {
    if (!e.isDirectory() || skipName(e.name) || isCandidateParent(e.name)) continue;
    stats.dirsChecked++;
    const hit = looksLikeProject(path.join(home, e.name));
    if (hit) add(hit);
  }

  // 2) 常见项目父目录：父目录本身 + 一级子目录，绝不向更深处递归
  for (const name of CANDIDATE_PARENTS) {
    if (items.length >= MAX_FOUND) break;
    const parent = path.join(home, name);
    try {
      const st = fs.lstatSync(parent);
      if (st.isSymbolicLink() || !st.isDirectory()) continue;
    } catch { continue; }
    stats.parentsChecked++;
    const self = looksLikeProject(parent);
    if (self) add(self);
    let checked = 0;
    for (const e of listDir(parent)) {
      if (checked >= MAX_CHILDREN || items.length >= MAX_FOUND) break;
      if (!e.isDirectory() || skipName(e.name)) { stats.skipped++; continue; }
      checked++; stats.dirsChecked++;
      const hit = looksLikeProject(path.join(parent, e.name));
      if (hit) add(hit);
    }
  }

  stats.found = items.length;
  stats.elapsedMs = Date.now() - started;
  return {
    roots: items.map((i) => i.path), items, stats, home,
    scope: '主目录顶层 + 常见项目父目录的一级子目录（只读、不递归全盘、不跟随符号链接）'
  };
}

module.exports = { discoverRoots, looksLikeProject, CANDIDATE_PARENTS, MAX_FOUND, MAX_CHILDREN };
