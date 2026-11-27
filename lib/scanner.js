'use strict';
/**
 * 只读扫描器。契约：只允许 fs.readdirSync / statSync / openSync('r') / readSync / closeSync。
 * 绝不写入、移动、重命名、删除用户项目目录，绝不执行用户代码，绝不跟随符号链接。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const EXCLUDE = new Set([
  'node_modules', '.git', '.svn', '.hg', 'dist', 'build', 'out', 'target', 'bin', 'obj',
  'venv', '.venv', '__pycache__', '.cache', '.idea', '.vscode', 'vendor', 'coverage',
  'AppData', '$RECYCLE.BIN', 'System Volume Information', '.next', '.nuxt', '.gradle',
  '.pytest_cache', '.mypy_cache', 'site-packages', 'Pods', 'DerivedData'
]);

const MARKERS = [
  ['.git', 3], ['package.json', 3], ['pyproject.toml', 3], ['Cargo.toml', 3],
  ['go.mod', 3], ['pom.xml', 3], ['build.gradle', 2], ['requirements.txt', 2],
  ['composer.json', 2], ['CMakeLists.txt', 2], ['mix.exs', 2], ['deno.json', 2],
  ['AGENTS.md', 1], ['CLAUDE.md', 1]
];

const SKILL_SUBDIRS = ['skills', '.claude/skills', '.workbuddy/skills', '.codebuddy/skills'];
/** 扫描与载荷共用的唯一白名单（单一来源，不得另写第二份）。 */
const TEXT_WHITELIST = new Set(['.md', '.txt', '.json', '.js', '.ts', '.tsx', '.jsx', '.py', '.java',
  '.go', '.rs', '.c', '.h', '.cpp', '.cs', '.rb', '.php', '.sh', '.yml', '.yaml', '.toml',
  '.sql', '.html', '.css', '.vue', '.xml', '.gradle', '.ini', '.env', '.bat', '.ps1']);
const TEXT_EXT = TEXT_WHITELIST; // 兼容别名
const MANIFEST_NAMES = new Set(['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml',
  'build.gradle', 'requirements.txt', 'composer.json', 'CMakeLists.txt', 'AGENTS.md', 'CLAUDE.md', 'SKILL.md']);
const MAX_FILE_BYTES = 256 * 1024;
const ENTRY_CANDIDATES = ['src/index.js', 'src/main.js', 'index.js', 'main.js', 'main.py',
  'app.py', 'src/main.ts', 'src/App.tsx', 'src/main/java', 'cmd/main.go', 'src/main.rs'];

const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
const isHiddenJunk = (name) => EXCLUDE.has(name);

function readText(file, limit = 65536) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > 512 * 1024) return '';
    const size = Math.min(st.size, limit);
    const buf = Buffer.alloc(size);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, size, 0); } finally { fs.closeSync(fd); }
    return buf.toString('utf8');
  } catch { return ''; }
}

function listDir(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
}

function markerScore(names) {
  let score = 0;
  const hit = [];
  for (const [marker, weight] of MARKERS) {
    if (names.includes(marker)) { score += weight; hit.push(marker); }
  }
  if (names.some((n) => /^readme(\.[a-z0-9]+)?$/i.test(n))) { score += 1; hit.push('README'); }
  if (names.some((n) => n.endsWith('.sln') || n.endsWith('.csproj'))) { score += 3; hit.push('*.sln/*.csproj'); }
  return { score, hit };
}

function parseFrontmatter(text) {
  const m = text.match(/^---\s*\n([\s\S]{0,6000}?)\n---/);
  const out = {};
  if (!m) return out;
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([A-Za-z_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    let val = kv[2].trim();
    // YAML 块标量（description: > 或 |）——续行缩进两格以上，需要拼回一句话
    if (/^[>|][+-]?$/.test(val)) {
      const block = [];
      while (i + 1 < lines.length && (/^\s{2,}/.test(lines[i + 1]) || /^\s*$/.test(lines[i + 1]))) {
        block.push(lines[i + 1].replace(/^\s{2,}/, ''));
        i++;
      }
      val = block.join(' ').replace(/\s+/g, ' ').trim();
    } else {
      val = val.replace(/^["']|["']$/g, '').trim();
    }
    if (val && val !== '>' && val !== '|') out[key] = val;
  }
  return out;
}

function detectTechStack(names, pkgText) {
  const tags = [];
  const has = (n) => names.includes(n);
  if (has('package.json')) tags.push('Node');
  if (has('pyproject.toml') || has('requirements.txt')) tags.push('Python');
  if (has('Cargo.toml')) tags.push('Rust');
  if (has('go.mod')) tags.push('Go');
  if (has('pom.xml') || has('build.gradle')) tags.push('Java');
  if (has('CMakeLists.txt')) tags.push('C/C++');
  if (/react|vite|next|vue|electron|typescript|express/i.test(pkgText)) {
    for (const t of ['React', 'Vite', 'Next', 'Vue', 'Electron', 'TypeScript', 'Express']) {
      if (new RegExp(t, 'i').test(pkgText)) tags.push(t);
    }
  }
  return [...new Set(tags)];
}

function staticHealth(dir, names, pkgText) {
  const hasReadme = names.some((n) => /^readme(\.[a-z0-9]+)?$/i.test(n));
  const hasLockfile = names.some((n) => /lock|Podfile\.lock/i.test(n));
  const hasEnvExample = names.some((n) => /^\.env\.example$/i.test(n));
  const entryFiles = ENTRY_CANDIDATES.filter((p) => {
    try { return fs.statSync(path.join(dir, p)).isFile(); } catch { return false; }
  });
  let runHint = null;
  try {
    const pkg = JSON.parse(pkgText || '{}');
    const s = pkg.scripts || {};
    if (s.dev) runHint = 'npm run dev';
    else if (s.start) runHint = 'npm start';
  } catch { /* 静态读取失败即留空，绝不执行 */ }
  // 保守判定：证据不全一律 unknown，不轻易声称「能跑」
  return {
    health: (hasReadme && entryFiles.length > 0 && hasLockfile) ? 'good' : 'unknown',
    healthTags: Object.entries({ hasReadme, hasEntry: entryFiles.length > 0, hasLockfile, hasEnvExample })
      .filter(([, v]) => v).map(([k]) => k),
    hasReadme, hasLockfile, hasEnvExample, entryFiles, runHint
  };
}

function collectSkills(dir, names) {
  const found = [];
  const addSkill = (skillPath, name, desc, sourceDir, confidence, manifestPath) => {
    found.push({
      id: hash(skillPath), absPath: skillPath, name, description: desc || '',
      sourceDir, manifestPath: manifestPath || '', confidence,
      contentSample: readText(manifestPath || skillPath, 2048).slice(0, 800),
      tags: [], referencedBy: [], source: 'local', lastScannedAt: new Date().toISOString()
    });
  };

  if (names.includes('SKILL.md')) {
    const p = path.join(dir, 'SKILL.md');
    const fm = parseFrontmatter(readText(p, 8192));
    addSkill(dir, fm.name || path.basename(dir), fm.description, 'SKILL.md', 0.98, p);
  }
  for (const [fileName, label] of [['AGENTS.md', 'AGENTS.md'], ['CLAUDE.md', 'CLAUDE.md']]) {
    if (names.includes(fileName) && !names.includes('SKILL.md')) {
      addSkill(path.join(dir, fileName), label, '', label, 0.6, path.join(dir, fileName));
    }
  }
  for (const sub of SKILL_SUBDIRS) {
    const skillRoot = path.join(dir, ...sub.split('/'));
    if (!names.includes(sub.split('/')[0])) continue;
    for (const e of listDir(skillRoot)) {
      if (!e.isDirectory()) continue;
      const manifest = path.join(skillRoot, e.name, 'SKILL.md');
      let text = '';
      try { if (fs.statSync(manifest).isFile()) text = readText(manifest, 8192); } catch { /* skip */ }
      if (!text) continue;
      const fm = parseFrontmatter(text);
      addSkill(path.join(skillRoot, e.name), fm.name || e.name, fm.description,
        sub, 0.95, manifest);
    }
  }
  return found;
}

/** 按唯一 TEXT_WHITELIST 建文件清单；载荷阶段只取这些条目，绝不重新发现路径。 */
function buildManifest(dir) {
  const out = [];
  const walk = (cur, rel, depth) => {
    if (depth > 3 || out.length >= 200) return;
    for (const e of listDir(cur)) {
      if (out.length >= 200) break;
      const childRel = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) {
        if (!EXCLUDE.has(e.name)) walk(path.join(cur, e.name), childRel, depth + 1);
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (!TEXT_WHITELIST.has(ext) && !MANIFEST_NAMES.has(e.name) && !/^readme/i.test(e.name)) continue;
        let st;
        try { st = fs.statSync(path.join(cur, e.name)); } catch { continue; }
        if (st.size > MAX_FILE_BYTES || st.size === 0) continue;
        out.push({ rel: childRel, size: st.size, sig: st.size + ':' + Math.round(st.mtimeMs) });
      }
    }
  };
  walk(dir, '', 0);
  return out;
}

/** 项目用途：优先清单字段，其次 README 首段，再兜底为技术特征推断（全部静态、不执行代码）。 */
function extractDescription(dir, names, pkgText, readmeText, techStack) {
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  try {
    const pkg = JSON.parse(pkgText || '{}');
    if (pkg.description) return clean(pkg.description);
  } catch { /* 清单不可解析时继续下一种来源 */ }
  for (const file of ['pyproject.toml', 'Cargo.toml']) {
    if (!names.includes(file)) continue;
    const m = readText(path.join(dir, file), 8192)
      .match(/description\s*=\s*["']([^"']{4,200})["']/i);
    if (m) return clean(m[1]);
  }
  if (readmeText) {
    for (const line of readmeText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 14)) {
      if (/^#{1,6}\s/.test(line) || /^[-=*>|`]/.test(line)) continue;
      if (/^!?\[.*\]\(/.test(line) || line.length < 12) continue;
      return clean(line.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, ''));
    }
  }
  return '由技术特征推断：' + (techStack.join(' / ') || '未识别技术栈') +
    ' 项目（未找到项目描述，建议补 README）';
}

function buildProject(dir, entries) {
  const names = entries.map((e) => e.name);
  const { score, hit } = markerScore(names);
  if (score < 3) return null;
  const pkgText = hit.includes('package.json') ? readText(path.join(dir, 'package.json'), 32768) : '';
  const readmeName = names.find((n) => /^readme(\.[a-z0-9]+)?$/i.test(n));
  const readmePath = readmeName ? path.join(dir, readmeName) : '';
  const readmeText = readmePath ? readText(readmePath, 8192) : '';
  const techStack = detectTechStack(names, pkgText);
  const health = staticHealth(dir, names, pkgText);
  return {
    id: hash(dir), absPath: dir, name: path.basename(dir), markers: hit,
    description: extractDescription(dir, names, pkgText, readmeText, techStack),
    techStack, language: '', packageManager: '',
    entryFiles: health.entryFiles, readmePath,
    readmeSummary: readmeText.replace(/\s+/g, ' ').slice(0, 300),
    topTree: entries.filter((e) => e.isDirectory()).slice(0, 24).map((e) => e.name),
    scripts: {}, runHint: health.runHint,
    hasLockfile: health.hasLockfile, hasEnvExample: health.hasEnvExample,
    health: health.health, healthTags: health.healthTags,
    lastModified: 0, lastScannedAt: new Date().toISOString(),
    fileCount: entries.length, sizeBytes: 0, skillIds: [], source: 'local', excluded: false,
    fileManifest: buildManifest(dir),
    manifestSig: crypto.createHash('sha1')
      .update(buildManifest(dir).map((f) => f.rel + f.sig).join('|')).digest('hex').slice(0, 16)
  };
}

function buildEdges(projects, skills) {
  const edges = [];
  for (const p of projects) {
    for (const s of skills) {
      const rel = path.relative(p.absPath, s.absPath);
      const contained = rel && !rel.startsWith('..') && !path.isAbsolute(rel);
      if (contained) {
        edges.push({
          id: hash(p.id + s.id + 'contain'), fromId: p.id, toId: s.id,
          kind: 'path-containment', confidence: 0.95,
          evidence: '技能目录位于项目根内', filePath: rel, line: 0,
          manualOverride: null, lastVerifiedAt: new Date().toISOString()
        });
        if (!p.skillIds.includes(s.id)) p.skillIds.push(s.id);
        if (!s.referencedBy.includes(p.id)) s.referencedBy.push(p.id);
      }
    }
  }
  // 低置信度文本提及：只读 README 前 8KB，仅作候选
  for (const p of projects) {
    if (!p.readmePath) continue;
    const text = readText(p.readmePath, 8192);
    for (const s of skills) {
      if (p.skillIds.includes(s.id) || s.name.length < 3) continue;
      if (text.toLowerCase().includes(s.name.toLowerCase())) {
        edges.push({
          id: hash(p.id + s.id + 'mention'), fromId: p.id, toId: s.id,
          kind: 'mention', confidence: 0.4, evidence: 'README 中出现技能名称',
          filePath: path.basename(p.readmePath), line: 0,
          manualOverride: null, lastVerifiedAt: new Date().toISOString()
        });
      }
    }
  }
  return edges;
}

/**
 * @param {string[]} roots 用户手动添加的扫描根目录，绝不自动全盘扫描
 * @param {{maxDepth?:number, onProgress?:Function}} options
 */
function scanRoots(roots, options = {}) {
  const started = Date.now();
  const maxDepth = options.maxDepth || 3;
  const projects = [];
  const skills = [];
  const seenProject = new Set();
  const seenSkill = new Set();
  const stats = { dirsVisited: 0, filesRead: 0, writeOps: 0, execOps: 0, errors: 0 };

  for (const root of roots) {
    const stack = [{ dir: root, depth: 0 }];
    while (stack.length) {
      const { dir, depth } = stack.pop();
      const entries = listDir(dir);
      if (!entries.length) { stats.errors++; continue; }
      stats.dirsVisited++;
      if (options.onProgress) options.onProgress(stats.dirsVisited);

      for (const s of collectSkills(dir, entries.map((e) => e.name))) {
        if (!seenSkill.has(s.id)) { seenSkill.add(s.id); skills.push(s); stats.filesRead++; }
      }
      const project = buildProject(dir, entries);
      if (project && !seenProject.has(project.id)) {
        seenProject.add(project.id); projects.push(project); stats.filesRead++;
        if (options.onProgress) options.onProgress(stats.dirsVisited);
        continue; // 识别到项目根：停止通用下探，避免钻进依赖目录
      }
      if (depth >= maxDepth) continue;
      for (const e of entries) {
        if (!e.isDirectory() || isHiddenJunk(e.name)) continue;
        stack.push({ dir: path.join(dir, e.name), depth: depth + 1 });
      }
    }
  }
  const edges = buildEdges(projects, skills);
  stats.projects = projects.length;
  stats.skills = skills.length;
  stats.edges = edges.length;
  stats.elapsedMs = Date.now() - started;
  return { version: 1, scannedAt: new Date().toISOString(), roots, projects, skills, edges, stats };
}

module.exports = { scanRoots, readText, listDir, hash, markerScore, extractDescription, EXCLUDE,
  TEXT_WHITELIST, TEXT_EXT, MANIFEST_NAMES, MAX_FILE_BYTES, buildManifest, ENTRY_CANDIDATES };
