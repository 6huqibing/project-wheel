'use strict';
/**
 * 三档载荷模板。契约：
 * - 档①为默认，只含绝对路径 + 项目摘要卡片，绝不写入静态体检结论。
 * - 档②/③ 任何截断都必须显式写入「已截断 / 已省略 N 文件」，不静默丢内容。
 * - 只读取用户项目文件，不写、不执行。
 */
const fs = require('node:fs');
const path = require('node:path');
const { readText, ENTRY_CANDIDATES } = require('./scanner');

const TIER_LIMITS = Object.freeze({
  1: { perFileChars: 0, totalChars: 6000, maxFiles: 0, tokenBudget: 2000 },
  2: { perFileChars: 6000, totalChars: 20000, maxFiles: 12, tokenBudget: 6000 },
  3: { perFileChars: 20000, totalChars: 200000, maxFiles: 200, tokenBudget: 50000 }
});

const TEMPLATES = Object.freeze([
  { id: 'tier1', tier: 1, name: '卡片（路径 + 摘要）', isDefault: true, enabled: true,
    desc: '绝对路径、技术栈、入口文件、一级目录、README 摘要。默认档，最省上下文。' },
  { id: 'tier2', tier: 2, name: '卡片 + 关键文件正文', isDefault: false, enabled: true,
    desc: '附 README、配置清单、入口代码正文，单文件与总量双重截断保护。' },
  { id: 'tier3', tier: 3, name: '全量源码快照', isDefault: false, enabled: true,
    desc: '打包成单个 Markdown，含 token 预算与省略清单；小项目适用，消耗较大。' }
]);

const MANIFESTS = ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml',
  'build.gradle', 'requirements.txt', 'composer.json', 'CMakeLists.txt', 'AGENTS.md'];

function priority(rel) {
  const n = path.basename(rel).toLowerCase();
  if (/^readme/.test(n)) return 0;
  if (MANIFESTS.includes(n)) return 1;
  if (ENTRY_CANDIDATES.some((e) => rel.replace(/\\/g, '/').endsWith(e))) return 2;
  return 3;
}

/** 清单只接受根目录内的规范相对路径；同时按 POSIX/Windows 规则拒绝盘符和遍历。 */
function safeRelativePath(rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0')) return false;
  if (path.posix.isAbsolute(rel) || path.win32.isAbsolute(rel) || path.win32.parse(rel).root) return false;
  return rel.split(/[\\/]+/).every((part) => part && part !== '.' && part !== '..');
}

function insideRoot(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
}

function boundaryFailure(rel) {
  return { stale: true, rel, reason: '索引记录未通过项目根目录边界或文件类型校验；请重建索引' };
}

/** 只取索引 fileManifest 中已记录的条目，绝不重新遍历用户目录。 */
function collectFiles(project, tier) {
  if (tier === 1) return [];
  const lim = TIER_LIMITS[tier];
  const manifest = Array.isArray(project.fileManifest) ? project.fileManifest : [];
  const found = manifest.filter((f) => f && safeRelativePath(f.rel)).map((f) => ({
    path: path.join(project.absPath, f.rel), rel: f.rel, size: f.size, sig: f.sig
  }));
  found.sort((a, b) => priority(a.rel) - priority(b.rel) || a.rel.localeCompare(b.rel));
  return found.slice(0, lim.maxFiles);
}

/** 内容过期检测：size/mtime 与索引不一致 -> INDEX_STALE，不自动重扫、不静默读取。 */
function validateManifest(project) {
  const manifest = Array.isArray(project.fileManifest) ? project.fileManifest : [];
  const rootReal = project.rootReal;
  if (typeof rootReal !== 'string' || !path.isAbsolute(rootReal)) {
    return { stale: true, rel: '', reason: '旧索引缺少固定 rootReal；请重建索引' };
  }
  try {
    const rootStat = fs.lstatSync(rootReal);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory() ||
      path.relative(rootReal, fs.realpathSync(rootReal)) !== '') return boundaryFailure('');
    const projectStat = fs.lstatSync(project.absPath);
    if (projectStat.isSymbolicLink() || !projectStat.isDirectory() ||
      !insideRoot(rootReal, fs.realpathSync(project.absPath))) return boundaryFailure('');
  } catch { return boundaryFailure(''); }
  for (const f of manifest) {
    if (!f || !safeRelativePath(f.rel)) return boundaryFailure(f && f.rel);
    const file = path.join(project.absPath, f.rel);
    let st;
    try { st = fs.lstatSync(file); }
    catch { return { stale: true, rel: f.rel, reason: '索引记录的文件已不存在' }; }
    if (st.isSymbolicLink() || !st.isFile()) return boundaryFailure(f.rel);
    let fileReal;
    try { fileReal = fs.realpathSync(file); }
    catch { return boundaryFailure(f.rel); }
    if (!insideRoot(rootReal, fileReal)) return boundaryFailure(f.rel);
    // 复用 readText 的句柄/realpath 校验；root 当前真实路径必须仍等于索引 rootReal。
    const sample = readText(file, 1, rootReal, rootReal);
    if (st.size > 0 && !sample) return boundaryFailure(f.rel);
    const recordedMtime = Number(String(f.sig).split(':')[1]);
    if (st.size !== f.size || Math.round(st.mtimeMs) !== recordedMtime) {
      return { stale: true, rel: f.rel, reason: 'size/mtime 与索引不一致' };
    }
  }
  return { stale: false };
}

function cardHeader(project) {
  const stack = (project.techStack || []).length ? project.techStack.join(' / ') : '未推断';
  const entries = (project.entryFiles || []).length ? project.entryFiles.join(', ') : '未识别';
  const tree = (project.topTree || []).length ? project.topTree.slice(0, 12).join(', ') : '无子目录';
  return [
    `# 项目卡片：${project.name}`,
    '',
    `- 绝对路径：\`${project.absPath}\``,
    `- 用途：${project.description || '未识别'}`,
    `- 技术栈：${stack}`,
    `- 入口文件：${entries}`,
    `- 一级目录：${tree}`,
    `- README 摘要：${project.readmeSummary || '（无 README）'}`,
    `- 命中特征：${(project.markers || []).join(', ') || '（无）'}`,
    '',
    '> 本卡片为静态索引摘要，未执行项目代码，不含可用性体检结论。'
  ].join('\n');
}

const FOOTER_RESERVE = 2048;
const MAX_REPORTED_NAMES = 8;
const MAX_REPORT_NAME_CHARS = 80;
const MAX_BLOCK_REL_CHARS = 160;

function clip(text, maxChars) {
  const value = String(text == null ? '' : text);
  if (value.length <= maxChars) return value;
  return maxChars <= 0 ? '' : value.slice(0, maxChars - 1) + '…';
}

function reportedNames(files) {
  return files.slice(0, MAX_REPORTED_NAMES)
    .map((f) => clip(f.rel, MAX_REPORT_NAME_CHARS)).join(', ') +
    (files.length > MAX_REPORTED_NAMES ? ' 等' : '');
}

function truncationNote(reasons, sampledChars, writtenChars) {
  if (!reasons.length) return '';
  return `\n\n> 已截断：原因=${reasons.join(' + ')}；已读取 ${sampledChars} 字符，已写入 ${writtenChars} 字符。`;
}

function renderPayload(project, tier, files) {
  tier = Object.prototype.hasOwnProperty.call(TIER_LIMITS, tier) ? Number(tier) : 1;
  const lim = TIER_LIMITS[tier];
  const template = TEMPLATES.find((t) => t.tier === tier);
  const fileList = Array.isArray(files) ? files : [];
  const section = tier > 1 ? '\n\n## 文件内容\n\n' : '';
  const contentLimit = lim.totalChars - FOOTER_RESERVE;
  const rawHeader = cardHeader(project);
  const header = clip(rawHeader, contentLimit - section.length);
  const headerTruncated = header.length < rawHeader.length;
  const base = header + section;

  const blocks = [];
  const loadedFiles = [];
  const truncationDetails = [];
  const perFileTruncated = [];
  const totalTruncated = [];
  let omittedFiles = 0;
  let budgetOmittedFiles = 0;
  let unreadableFiles = 0;
  let used = base.length;

  if (tier > 1) {
    for (const f of fileList) {
      if (!f || !safeRelativePath(f.rel)) {
        omittedFiles++; unreadableFiles++; continue;
      }
      const separatorChars = blocks.length ? 2 : 0;
      const available = contentLimit - used - separatorChars;
      const displayRel = clip(f.rel, MAX_BLOCK_REL_CHARS);
      const prefix = `### \`${displayRel}\`\n\n\`\`\`text\n`;
      const suffix = '\n```';
      if (available < prefix.length + suffix.length) {
        omittedFiles++; budgetOmittedFiles++; continue;
      }

      // 根目录边界与最终载荷读取共用 readText，禁止直接传入外部路径。
      const raw = readText(f.path, lim.perFileChars + 1, project.rootReal, project.rootReal);
      if (!raw) { omittedFiles++; unreadableFiles++; continue; }
      const desiredBody = Math.min(raw.length, lim.perFileChars);
      const reasons = [];
      if (raw.length > lim.perFileChars) reasons.push(`单文件字符上限 ${lim.perFileChars}`);
      let bodyChars = desiredBody;
      let note = truncationNote(reasons, raw.length, bodyChars);
      // note 自身的位数也计入封装；最多迭代几次即可稳定。
      for (let i = 0; i < 4; i++) {
        const maxBody = available - prefix.length - suffix.length - note.length;
        const next = Math.min(desiredBody, Math.max(0, maxBody));
        if (next < desiredBody && !reasons.includes(`总字符上限 ${lim.totalChars}`)) {
          reasons.push(`总字符上限 ${lim.totalChars}`);
        }
        if (next === bodyChars) break;
        bodyChars = next;
        note = truncationNote(reasons, raw.length, bodyChars);
      }
      note = truncationNote(reasons, raw.length, bodyChars);
      const body = raw.slice(0, bodyChars);
      let block = prefix + body + note + suffix;
      if (block.length > available) {
        bodyChars = Math.max(0, bodyChars - (block.length - available));
        note = truncationNote(reasons, raw.length, bodyChars);
        block = prefix + raw.slice(0, bodyChars) + note + suffix;
      }
      if (block.length > available) {
        omittedFiles++; budgetOmittedFiles++; continue;
      }

      blocks.push(block);
      used += separatorChars + block.length;
      loadedFiles.push(f.rel);
      if (reasons.length) {
        truncationDetails.push({ rel: f.rel, reasons: [...reasons] });
        if (reasons.some((reason) => reason.startsWith('单文件字符上限'))) perFileTruncated.push(f);
        if (reasons.some((reason) => reason.startsWith('总字符上限'))) totalTruncated.push(f);
      }
    }
  }

  const content = base + blocks.join('\n\n');
  const truncatedFiles = truncationDetails.map((item) => item.rel);
  const makeFooter = (totalGuess) => {
    const footer = [];
    if (headerTruncated) footer.push(`> 卡片头部已截断：原因=总字符上限 ${lim.totalChars} 字符。`);
    if (budgetOmittedFiles) footer.push(`> 已省略 ${budgetOmittedFiles} 个文件：原因=总量上限 ${lim.totalChars} 字符。`);
    if (unreadableFiles) footer.push(`> 已省略 ${unreadableFiles} 个文件：原因=为空、不可读或未通过根目录安全校验。`);
    if (perFileTruncated.length) {
      footer.push(`> 已截断 ${perFileTruncated.length} 个文件：原因=单文件字符上限 ${lim.perFileChars}；${reportedNames(perFileTruncated)}`);
    }
    if (totalTruncated.length) {
      footer.push(`> 已截断 ${totalTruncated.length} 个文件：原因=总字符上限 ${lim.totalChars}；${reportedNames(totalTruncated)}`);
    }
    footer.push(`> 载荷档位：${template.name}；已写入约 ${totalGuess} 字符；token 预估约 ${Math.ceil(totalGuess / 4)}（按 4 字符/token 粗估，非精确计数）。`);
    return footer.join('\n');
  };

  let totalGuess = content.length;
  let text = '';
  for (let i = 0; i < 10; i++) {
    text = content + '\n\n' + makeFooter(totalGuess);
    if (text.length === totalGuess) break;
    totalGuess = text.length;
  }
  const totalChars = text.length;
  const truncated = headerTruncated || truncatedFiles.length > 0 || omittedFiles > 0;
  const reasons = [];
  if (headerTruncated) reasons.push(`总字符上限 ${lim.totalChars}`);
  if (perFileTruncated.length) reasons.push(`单文件字符上限 ${lim.perFileChars}`);
  if (totalTruncated.length || budgetOmittedFiles) reasons.push(`总字符上限 ${lim.totalChars}`);
  if (unreadableFiles) reasons.push('文件为空、不可读或未通过根目录安全校验');
  return {
    text, tier, templateId: template.id,
    tokenEstimate: Math.ceil(totalChars / 4), totalChars,
    truncated, truncatedReason: [...new Set(reasons)].join('；'),
    truncatedFiles, truncationDetails, omittedFiles, budgetOmittedFiles, unreadableFiles,
    loadedFiles, limits: lim
  };
}

module.exports = { TIER_LIMITS, TEMPLATES, collectFiles, validateManifest, renderPayload, cardHeader };
