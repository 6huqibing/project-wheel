'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const PAYLOAD_NAME = /^(?:card-.+\.md|bundle-.+\.zip)$/;

function pathKey(file) {
  const resolved = path.resolve(file);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isPayloadDirectlyIn(tempDir, file) {
  if (typeof file !== 'string' || !PAYLOAD_NAME.test(path.basename(file))) return false;
  return pathKey(path.dirname(file)) === pathKey(tempDir);
}

/**
 * 只清理应用专属 tempDir 直属的 card-*.md / bundle-*.zip 普通文件。
 * 注册表项只有在 unlink 成功后删除；符号链接及目录项一律跳过。
 */
function cleanTempPayloads(tempDir, registry, options = {}) {
  const fsImpl = options.fsImpl || fs;
  const force = options.force === true;
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const ttlMs = Number.isFinite(options.ttlMs) && options.ttlMs >= 0
    ? options.ttlMs : DEFAULT_TTL_MS;
  const base = path.resolve(tempDir);

  let dirStat;
  try { dirStat = fsImpl.lstatSync(base); }
  catch { return 0; }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return 0;

  const candidates = new Map();
  for (const [registered, expiresAt] of registry || []) {
    if (!isPayloadDirectlyIn(base, registered)) continue;
    const file = path.resolve(registered);
    candidates.set(pathKey(file), { file, registryKey: registered, expiresAt });
  }

  let names = [];
  try { names = fsImpl.readdirSync(base); } catch { /* 仍重试已登记且到期的文件 */ }
  for (const name of names) {
    if (!PAYLOAD_NAME.test(name)) continue;
    const file = path.join(base, name);
    const key = pathKey(file);
    if (!candidates.has(key)) candidates.set(key, { file, registryKey: undefined, expiresAt: undefined });
  }

  let removed = 0;
  for (const candidate of candidates.values()) {
    const registered = candidate.registryKey !== undefined;
    if (!force && registered && candidate.expiresAt > now) continue;

    let stat;
    try { stat = fsImpl.lstatSync(candidate.file); }
    catch { continue; }
    if (stat.isSymbolicLink() || !stat.isFile()) continue;
    if (!force && !registered && stat.mtimeMs > now - ttlMs) continue;

    try { fsImpl.unlinkSync(candidate.file); }
    catch { continue; }
    removed++;
    if (registered) registry.delete(candidate.registryKey);
  }
  return removed;
}

module.exports = { cleanTempPayloads, DEFAULT_TTL_MS };
