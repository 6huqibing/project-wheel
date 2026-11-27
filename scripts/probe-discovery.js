'use strict';
/**
 * 本机自动发现只读探测：只输出统计数字，不输出任何项目名或私人路径。
 * 运行：node scripts/probe-discovery.js
 */
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const { discoverRoots } = require(path.join(ROOT, 'lib', 'discover'));
const { scanRoots } = require(path.join(ROOT, 'lib', 'scanner'));

const r = discoverRoots();
const idx = scanRoots(r.roots, { maxDepth: 3 });
console.log('DISCOVERY_PROBE_JSON=' + JSON.stringify({
  found: r.stats.found,
  parentsChecked: r.stats.parentsChecked,
  dirsChecked: r.stats.dirsChecked,
  discoverMs: r.stats.elapsedMs,
  writeOps: r.stats.writeOps,
  execOps: r.stats.execOps,
  indexProjects: idx.projects.length,
  indexSkills: idx.skills.length,
  indexEdges: idx.edges.length,
  indexWriteOps: idx.stats.writeOps,
  indexExecOps: idx.stats.execOps,
  scanMs: idx.stats.elapsedMs,
  scope: r.scope
}));
