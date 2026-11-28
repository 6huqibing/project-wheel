'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { zipSync, strToU8 } = require('fflate');
const { collectFiles, validateManifest } = require('./payload');
const { readText, isSensitivePath, containsSensitiveContent } = require('./scanner');

const MAX_FILES = 200;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;

function bundleError(code, message) {
  return Object.assign(new Error(message), { code });
}

function samePath(a, b) {
  return path.relative(a, b) === '';
}

function insideRoot(rootReal, target) {
  const rel = path.relative(rootReal, target);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
}

function cleanField(value, maxChars) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  return text.length > maxChars ? text.slice(0, maxChars) + '…' : text;
}

function startHere(project, omittedFiles) {
  const stack = Array.isArray(project.techStack) ? project.techStack.join(' / ') : project.techStack;
  return [
    '# START-HERE：项目源码快照',
    '',
    '这是项目源码快照，请先阅读再按需求协作。',
    '',
    `- 项目名：${cleanField(project.name, 200) || '未命名'}`,
    `- 用途：${cleanField(project.description, 1000) || '未识别'}`,
    `- 技术栈：${cleanField(stack, 1000) || '未推断'}`,
    `- 本地绝对路径（仅供参考）：\`${cleanField(project.absPath, 8192)}\``,
    '',
    '本地绝对路径仅作参考，不代表对话环境拥有相同目录、依赖或系统服务。',
    '不要假设本地环境可运行；请先检查项目说明、依赖与配置，再按实际需求协作。',
    '本包只包含索引白名单内的文本源码，不包含依赖目录、二进制文件或 Git 元数据。',
    '默认排除 .env、私钥、凭证文件及疑似密钥内容，避免把敏感信息带入对话。',
    '',
    `快照限额：最多 ${MAX_FILES} 个源码文件，单文件不超过 256 KiB，全部解压内容不超过 20 MiB。`,
    `本次因限额、重复项或不可读而省略 ${omittedFiles} 个文件；实际收录以 project/ 下文件为准。`,
    ''
  ].join('\n');
}

/** 固定 rootReal，并拒绝项目路径及文件路径中的任意符号链接 / junction。 */
function validatePlainPath(project, rel) {
  const rootReal = project.rootReal;
  const projectPath = path.resolve(project.absPath);
  if (!insideRoot(rootReal, projectPath) || !insideRoot(rootReal, fs.realpathSync(projectPath))) {
    throw bundleError('BUNDLE_BOUNDARY', '项目目录不在固定 rootReal 边界内');
  }
  let directory = path.resolve(rootReal);
  const projectParts = path.relative(directory, projectPath).split(path.sep).filter(Boolean);
  for (const part of projectParts) {
    directory = path.join(directory, part);
    const stat = fs.lstatSync(directory);
    if (stat.isSymbolicLink() || !stat.isDirectory() ||
        !samePath(fs.realpathSync(directory), directory)) {
      throw bundleError('BUNDLE_BOUNDARY', '项目目录路径包含符号链接或 junction');
    }
  }
  if (!rel) return null;

  const parts = rel.split('/');
  let current = projectPath;
  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i]);
    let stat;
    try { stat = fs.lstatSync(current); }
    catch { throw bundleError('INDEX_STALE', `索引文件已不存在：${rel}`); }
    const final = i === parts.length - 1;
    if (stat.isSymbolicLink() || (final ? !stat.isFile() : !stat.isDirectory()) ||
        !samePath(fs.realpathSync(current), current) || !insideRoot(rootReal, fs.realpathSync(current))) {
      throw bundleError('BUNDLE_BOUNDARY', `项目路径包含链接或越界内容：${rel}`);
    }
    if (final) return { file: current, stat };
  }
  throw bundleError('BUNDLE_BOUNDARY', `非法项目文件路径：${rel}`);
}

function currentSignature(stat) {
  return `${stat.size}:${Math.round(stat.mtimeMs)}`;
}

/**
 * 从已校验的索引清单创建源码 ZIP；不遍历目录、不执行项目代码。
 * 限额文件显式省略，链接和越界内容则失败关闭。
 */
function createProjectBundle(project) {
  if (!project || typeof project !== 'object') {
    throw bundleError('INVALID_PROJECT', '项目不存在或索引记录无效');
  }
  if (!Array.isArray(project.fileManifest)) {
    throw bundleError('INVALID_MANIFEST', '项目缺少 fileManifest，请重建索引');
  }
  const stale = validateManifest(project);
  if (stale.stale) {
    throw bundleError('INDEX_STALE',
      `INDEX_STALE：${stale.rel || '项目根目录'}：${stale.reason}。请重建索引。`);
  }
  validatePlainPath(project, '');

  const candidates = collectFiles(project, 3);
  const omittedReasons = {};
  let omittedFiles = Math.max(0, project.fileManifest.length - candidates.length);
  if (omittedFiles) omittedReasons.fileLimit = omittedFiles;
  const omit = (reason) => { omittedFiles++; omittedReasons[reason] = (omittedReasons[reason] || 0) + 1; };

  const baseStart = strToU8(startHere(project, 0));
  const maxStart = strToU8(startHere(project, MAX_FILES));
  const startReserve = Math.max(0, maxStart.byteLength - baseStart.byteLength);
  const sourceBudget = MAX_TOTAL_BYTES - baseStart.byteLength - startReserve;
  const entries = { 'START-HERE.md': baseStart };
  const files = [];
  const seen = new Set();
  let sourceBytes = 0;

  for (const candidate of candidates) {
    const rel = candidate.rel.replace(/\\/g, '/');
    if (isSensitivePath(rel)) { omit('sensitive'); continue; }
    const key = process.platform === 'win32' ? rel.toLowerCase() : rel;
    if (seen.has(key)) { omit('duplicate'); continue; }
    seen.add(key);

    let checked;
    try { checked = validatePlainPath(project, rel); }
    catch (error) {
      if (error.code === 'INDEX_STALE') throw error;
      throw error;
    }
    if (!Number.isSafeInteger(candidate.size) || candidate.size < 0 ||
        candidate.size > MAX_FILE_BYTES || checked.stat.size > MAX_FILE_BYTES) {
      omit('fileLimit'); continue;
    }

    const text = readText(checked.file, MAX_FILE_BYTES + 1, project.rootReal, project.rootReal,
      MAX_FILE_BYTES);
    if (containsSensitiveContent(text)) { omit('sensitive'); continue; }
    const bytes = strToU8(text);
    let after;
    try { after = fs.lstatSync(checked.file); }
    catch { throw bundleError('INDEX_STALE', `索引文件已不存在：${rel}`); }
    if (after.dev !== checked.stat.dev || after.ino !== checked.stat.ino ||
        currentSignature(after) !== currentSignature(checked.stat) ||
        String(candidate.sig) !== currentSignature(after)) {
      throw bundleError('INDEX_STALE', `索引文件在打包期间发生变化：${rel}。请重建索引。`);
    }
    if (!text && candidate.size > 0) { omit('unreadable'); continue; }
    if (bytes.byteLength > MAX_FILE_BYTES) { omit('fileLimit'); continue; }
    if (sourceBytes + bytes.byteLength > sourceBudget) { omit('totalLimit'); continue; }

    entries[`project/${rel}`] = bytes;
    files.push(rel);
    sourceBytes += bytes.byteLength;
  }

  entries['START-HERE.md'] = strToU8(startHere(project, omittedFiles));
  const totalBytes = Object.values(entries).reduce((sum, bytes) => sum + bytes.byteLength, 0);
  if (totalBytes > MAX_TOTAL_BYTES) {
    throw bundleError('BUNDLE_TOTAL_LIMIT', '项目包解压内容超过 20 MiB 上限');
  }
  return { bytes: zipSync(entries), files, omittedFiles, omittedReasons, totalBytes };
}

module.exports = { createProjectBundle, MAX_FILES, MAX_FILE_BYTES, MAX_TOTAL_BYTES };
