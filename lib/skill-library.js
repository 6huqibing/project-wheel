'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { isGitHubRepositoryUrl } = require('./ipc-policy');

const MAX_SKILLS = 200;

function clean(value, max) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function loadSkills(dataDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dataDir, 'skills.json'), 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((skill) => skill && typeof skill.id === 'string' && typeof skill.url === 'string')
      .slice(0, MAX_SKILLS);
  } catch { return []; }
}

function saveSkills(dataDir, skills) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'skills.json'), JSON.stringify(skills.slice(0, MAX_SKILLS), null, 2));
}

function addGitHubSkill(dataDir, repo) {
  if (!repo || !isGitHubRepositoryUrl(repo.url)) throw new Error('只能添加 GitHub 公开仓库技能');
  if (String(repo.description || '').length > 500) throw new Error('技能描述不能超过 500 字符');
  const fullName = clean(repo.fullName || repo.name || new URL(repo.url).pathname.slice(1), 160);
  const topics = Array.isArray(repo.topics)
    ? [...new Set(repo.topics.map((topic) => clean(topic, 40)).filter(Boolean))].slice(0, 6)
    : [];
  const skill = {
    id: 'github:' + fullName.toLowerCase(),
    name: fullName,
    kind: 'skill',
    description: clean(repo.description || 'GitHub 公开仓库技能引用', 500),
    url: repo.url,
    homepage: clean(repo.homepage, 300),
    stars: Math.max(0, Number(repo.stars) || 0),
    forks: Math.max(0, Number(repo.forks) || 0),
    language: clean(repo.language || '未标注', 60),
    topics,
    stack: [clean(repo.language || '未标注', 60), ...topics.slice(0, 2)],
    markers: ['GitHub 技能'],
    source: 'GitHub 技能',
    absPath: '',
    manifestPath: '',
    addedAt: new Date().toISOString()
  };
  const skills = loadSkills(dataDir).filter((entry) => entry.id !== skill.id);
  skills.unshift(skill);
  saveSkills(dataDir, skills);
  return skill;
}

function removeSkill(dataDir, id) {
  const skills = loadSkills(dataDir);
  const next = skills.filter((skill) => skill.id !== id);
  if (next.length === skills.length) return false;
  saveSkills(dataDir, next);
  return true;
}

function mergeSkills(index, dataDir) {
  const existing = Array.isArray(index && index.skills) ? index.skills : [];
  const custom = loadSkills(dataDir);
  const merged = [];
  const seen = new Set();
  for (const skill of existing) {
    if (!skill || typeof skill.id !== 'string' || seen.has(skill.id)) continue;
    // GitHub 技能只以 skills.json 为准：更新时覆盖旧快照，移除后不留索引残影。
    if (skill.id.startsWith('github:')) continue;
    seen.add(skill.id);
    merged.push(skill);
  }
  for (const skill of custom) {
    if (seen.has(skill.id)) continue;
    seen.add(skill.id);
    merged.push(skill);
  }
  return { ...(index || {}), skills: merged };
}

module.exports = { loadSkills, saveSkills, addGitHubSkill, removeSkill, mergeSkills, MAX_SKILLS };
