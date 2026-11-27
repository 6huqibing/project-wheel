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

/** 只取索引 fileManifest 中已记录的条目，绝不重新遍历用户目录。 */
function collectFiles(project, tier) {
  if (tier === 1) return [];
  const lim = TIER_LIMITS[tier];
  const manifest = Array.isArray(project.fileManifest) ? project.fileManifest : [];
  const found = manifest.map((f) => ({
    path: path.join(project.absPath, f.rel), rel: f.rel, size: f.size, sig: f.sig
  }));
  found.sort((a, b) => priority(a.rel) - priority(b.rel) || a.rel.localeCompare(b.rel));
  return found.slice(0, lim.maxFiles);
}

/** 内容过期检测：size/mtime 与索引不一致 -> INDEX_STALE，不自动重扫、不静默读取。 */
function validateManifest(project) {
  const manifest = Array.isArray(project.fileManifest) ? project.fileManifest : [];
  for (const f of manifest) {
    let st;
    try { st = fs.statSync(path.join(project.absPath, f.rel)); }
    catch { return { stale: true, rel: f.rel, reason: '索引记录的文件已不存在' }; }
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

function renderPayload(project, tier, files) {
  const lim = TIER_LIMITS[tier] || TIER_LIMITS[1];
  const parts = [cardHeader(project)];
  const truncatedFiles = [];
  const loadedFiles = [];
  let total = parts[0].length;
  let omittedFiles = 0;

  if (tier > 1) {
    parts.push('', '## 文件内容', '');
    for (const f of files) {
      if (total >= lim.totalChars) { omittedFiles++; continue; }
      // 多读 1 个字符用于判定「确实被截断」，避免静默丢内容
      const raw = readText(f.path, lim.perFileChars + 1);
      const budget = Math.min(lim.perFileChars, Math.max(0, lim.totalChars - total - 240));
      if (!raw) { omittedFiles++; continue; }
      const cut = raw.length > budget;
      const reason = raw.length > lim.perFileChars
        ? `单文件上限 ${lim.perFileChars}` : `总量上限 ${lim.totalChars}`;
      const body = cut ? raw.slice(0, Math.max(0, budget - 120)) : raw;
      const note = cut
        ? `\n\n> 已截断：原因=${reason}；原始 ${raw.length} 字符，已写入 ${body.length} 字符。` : '';
      const block = [`### \`${f.rel}\``, '', '```text', body + note, '```', ''].join('\n');
      parts.push(block);
      total += block.length;
      loadedFiles.push(f.rel);
      if (cut) truncatedFiles.push(f.rel);
    }
  }

  const footer = [];
  if (omittedFiles > 0) footer.push(`> 已省略 ${omittedFiles} 个文件：原因=总量上限 ${lim.totalChars} 字符；此时已写入 ${total} 字符。`);
  if (truncatedFiles.length) footer.push(`> 已截断 ${truncatedFiles.length} 个文件：${truncatedFiles.slice(0, 8).join(', ')}${truncatedFiles.length > 8 ? ' 等' : ''}；原因=单文件上限 ${lim.perFileChars} 字符。`);
  footer.push(`> 载荷档位：${TEMPLATES.find((t) => t.tier === tier).name}；已写入约 ${total} 字符；token 预估约 ${Math.ceil(total / 4)}（按 4 字符/token 粗估，非精确计数）。`);
  parts.push('', ...footer);

  const truncated = truncatedFiles.length > 0 || omittedFiles > 0;
  const truncatedReason = truncatedFiles.length
    ? `单文件字符上限 ${lim.perFileChars}`
    : omittedFiles > 0 ? `总字符上限 ${lim.totalChars}` : '';
  return {
    text: parts.join('\n'), tier, templateId: TEMPLATES.find((t) => t.tier === tier).id,
    tokenEstimate: Math.ceil(total / 4), totalChars: total,
    truncated, truncatedReason,
    truncatedFiles, omittedFiles, loadedFiles, limits: lim
  };
}

module.exports = { TIER_LIMITS, TEMPLATES, collectFiles, validateManifest, renderPayload, cardHeader };
