'use strict';

const ICONS = {
  project: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M8 12h8M8 15h5"/></svg>',
  skill: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 15 6-6M7 17l-1 1a3.5 3.5 0 0 1-5-5l5-5a3.5 3.5 0 0 1 5 0M17 7l1-1a3.5 3.5 0 0 1 5 5l-5 5a3.5 3.5 0 0 1-5 0" transform="translate(1 0) scale(.92)"/></svg>',
  github: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 6-6 6 6 6M16 6l6 6-6 6M14 3l-4 18"/></svg>'
};

const PROJECTS = [
  { id: 'project-wheel', name: '项目轮盘', kind: 'project', description: '把本机项目与技能收进齿轮轮盘，快速检索、查看用途并生成可粘贴到 AI 对话的项目卡片。', stack: ['Electron', 'JavaScript'], markers: ['package.json', 'README.md'], skills: ['frontend-design', 'webapp-testing'], source: '本项目', demo: false },
  { id: 'manga-drama', name: 'AI 漫剧工作台', kind: 'project', description: '从完结小说提取角色与场景，生成剧本、分镜和视频提示词，形成完整的 AI 漫剧制作资料。', stack: ['Python', 'AI 工作流'], markers: ['脚本', '素材目录'], skills: ['ai-manga-drama'], source: '演示目录', demo: true },
  { id: 'knowledge-base', name: '个人知识库', kind: 'project', description: '把零散笔记、项目经验与阅读素材整理成可检索、可复用的知识卡片。', stack: ['Markdown', '知识管理'], markers: ['分类目录', '卡片模板'], skills: ['distill-knowledge'], source: '演示目录', demo: true },
  { id: 'data-dashboard', name: '数据看板', kind: 'project', description: '集中展示业务指标与趋势，支持筛选、对比和异常提醒，让决策有数据依据。', stack: ['Vue', '数据可视化'], markers: ['package.json', '图表组件'], skills: ['frontend-design'], source: '演示目录', demo: true },
  { id: 'auto-publish', name: '自动发布工具', kind: 'project', description: '将网站构建、校验和发布串成一条可重复执行的流水线，减少手工操作。', stack: ['Node.js', '自动化'], markers: ['构建脚本', '部署配置'], skills: ['webapp-testing'], source: '演示目录', demo: true },
  { id: 'skill-lab', name: '技能实验室', kind: 'project', description: '沉淀可复用的 AI 技能与提示词，通过统一规范提升不同任务中的执行质量。', stack: ['Skill', 'Prompt'], markers: ['SKILL.md', '示例目录'], skills: ['superpowers', 'skill-creator'], source: '演示目录', demo: true }
];

const SKILLS = [
  { id: 'frontend-design', name: 'frontend-design', kind: 'skill', description: '为新产品和界面建立明确的视觉方向，处理字体、配色、布局与交互细节。', stack: ['前端设计', '视觉系统'], markers: ['SKILL.md'], skills: [], source: '内置技能', demo: true },
  { id: 'superpowers', name: 'superpowers', kind: 'skill', description: '覆盖需求梳理、计划、测试驱动开发、调试与完成前验证的软件开发方法论。', stack: ['开发流程', '质量保障'], markers: ['SKILL.md'], skills: [], source: '内置技能', demo: true },
  { id: 'webapp-testing', name: 'webapp-testing', kind: 'skill', description: '使用浏览器自动化验证本地网页功能，捕获截图、控制台错误与交互问题。', stack: ['Playwright', '浏览器测试'], markers: ['SKILL.md'], skills: [], source: '内置技能', demo: true },
  { id: 'office-docx', name: 'office-docx', kind: 'skill', description: '创建、读取和编辑 Word 文档，支持正文、排版、表格、图文以及批注修订。', stack: ['DOCX', '文档处理'], markers: ['SKILL.md'], skills: [], source: '内置技能', demo: true },
  { id: 'ai-manga-drama', name: 'ai-manga-drama', kind: 'skill', description: '从小说自动生成漫剧制作资料，包括角色场景、剧本、分镜和视频提示词。', stack: ['AI 漫剧', '内容生产'], markers: ['SKILL.md'], skills: [], source: '内置技能', demo: true },
  { id: 'distill-knowledge', name: 'distill-knowledge', kind: 'skill', description: '把个人洞见、项目经验和零散素材整理成能讲清楚、能验证、能复用的知识卡片。', stack: ['知识卡片', '经验沉淀'], markers: ['SKILL.md'], skills: [], source: '内置技能', demo: true }
];

const state = {
  kind: 'project', selectedId: PROJECTS[0].id, query: '', projects: PROJECTS, skills: SKILLS,
  repos: [], imported: false, githubLoading: false, githubError: '', githubPage: 1,
  githubTotal: 0, githubSeq: 0, githubController: null, githubSort: 'stars'
};
const GITHUB_PER_PAGE = 12;
const GITHUB_MAX_RESULTS = 1000;
const GITHUB_SORTS = new Set(['stars', 'updated']);
const GITHUB_SORT_NAMES = { stars: 'Star 最多', updated: '最近更新' };
const KIND_NAMES = { project: '项目', skill: '技能', github: 'GitHub 仓库' };
const $ = (selector) => document.querySelector(selector);
const currentItems = () => state.kind === 'project' ? state.projects : state.kind === 'skill' ? state.skills : state.repos;
const filteredItems = () => currentItems().filter(matches);
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

function focusByDataId(container, id) {
  if (!id) return;
  const target = [...container.querySelectorAll('[data-id]')].find((element) => element.dataset.id === id);
  target?.focus({ preventScroll: true });
}

function matches(item) {
  if (item.kind === 'github') return true;
  const query = state.query.trim().toLowerCase();
  if (!query) return true;
  return [item.name, item.description, item.stack.join(' '), item.markers.join(' ')].join(' ').toLowerCase().includes(query);
}

function selectedItem() {
  return filteredItems().find((item) => item.id === state.selectedId) || null;
}

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('is-visible');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('is-visible'), 2600);
}

async function searchGitHub(page = 1) {
  const query = state.query.trim();
  const seq = ++state.githubSeq;
  state.githubController?.abort();
  const controller = new AbortController();
  state.githubController = controller;
  state.githubError = '';
  if (!query) {
    state.repos = []; state.githubLoading = false; state.githubTotal = 0; state.githubPage = 1;
    state.selectedId = null; renderAll(); return;
  }
  state.repos = [];
  state.selectedId = null;
  state.githubLoading = true;
  state.githubPage = Math.max(1, Math.min(Number(page) || 1, 34));
  renderAll();
  try {
    const result = await PW.searchRepositories(query, {
      page: state.githubPage, perPage: GITHUB_PER_PAGE, sort: state.githubSort, signal: controller.signal
    });
    if (seq !== state.githubSeq || state.kind !== 'github') return;
    state.repos = result.items;
    state.githubTotal = result.totalCount;
    state.githubPage = result.page;
    state.selectedId = result.items[0]?.id || null;
  } catch (error) {
    if (error.name === 'AbortError' || seq !== state.githubSeq || state.kind !== 'github') return;
    state.githubError = error.message;
    state.repos = []; state.githubTotal = 0; state.selectedId = null;
  } finally {
    if (seq === state.githubSeq && state.kind === 'github') {
      state.githubLoading = false;
      state.githubController = null;
      renderAll();
    }
  }
}

function renderCatalog() {
  const list = $('#catalog-list');
  const focusedId = document.activeElement?.closest('.catalog-item')?.dataset.id;
  const items = filteredItems();
  const query = state.query.trim();
  const empty = state.kind === 'github'
    ? (state.githubLoading ? '正在搜索 GitHub…' : state.githubError ? 'GitHub 搜索失败<br>请查看错误信息后重试' : query ? '没有找到匹配仓库<br>换个关键词或筛选条件试试' : '输入关键词搜索公开仓库')
    : '没有匹配的内容<br>试试更短的关键词';
  list.setAttribute('aria-label', KIND_NAMES[state.kind] + '列表');
  list.setAttribute('aria-busy', String(state.kind === 'github' && state.githubLoading));
  list.innerHTML = items.length ? items.map((item) => `
    <button class="catalog-item ${item.id === state.selectedId ? 'is-selected' : ''}" type="button" role="option" aria-selected="${item.id === state.selectedId}" data-id="${escapeHtml(item.id)}">
      <span class="item-glyph">${ICONS[item.kind]}</span>
      <span class="item-copy"><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.stack.join(' · '))}</small></span>
    </button>`).join('') : '<div class="empty-state">' + empty + '</div>';
  focusByDataId(list, focusedId);
  const isGitHub = state.kind === 'github';
  const hasError = isGitHub && !!state.githubError;
  $('#catalog-source').textContent = isGitHub ? 'GitHub 公共搜索' : state.imported ? '含本机导入' : '演示目录';
  $('#catalog-status').textContent = isGitHub
    ? hasError ? '搜索失败 · 请重试' : state.githubLoading ? '正在搜索… · 按 ' + GITHUB_SORT_NAMES[state.githubSort] + ' 排序' : query ? '找到 ' + state.githubTotal + ' 个仓库 · 按 ' + GITHUB_SORT_NAMES[state.githubSort] + ' 排序 · 最多 34 页' : '无需登录 · 不上传本地文件'
    : state.imported ? '本机目录名已导入 · 文件内容未上传' : '本地演示数据 · 不上传文件内容';
  $('#github-feedback').hidden = !hasError;
  $('#github-feedback-text').textContent = state.githubError;
  const reachableTotal = Math.min(Math.max(0, state.githubTotal), GITHUB_MAX_RESULTS);
  const totalPages = Math.min(34, Math.max(1, Math.ceil(reachableTotal / GITHUB_PER_PAGE)));
  $('#github-pager').hidden = !isGitHub || !query || state.githubLoading || hasError;
  $('#github-suggestions').hidden = !isGitHub || !!query || state.githubLoading || hasError;
  $('#github-prev').disabled = state.githubLoading || hasError || state.githubPage <= 1 || !state.repos.length;
  $('#github-next').disabled = state.githubLoading || hasError || !state.repos.length || state.githubPage >= totalPages;
  $('#github-page').textContent = query ? '第 ' + state.githubPage + ' / ' + totalPages + ' 页' : '第 0 页';
}

function renderWheel() {
  const focusedId = document.activeElement?.closest('.orbit-node')?.dataset.id;
  const items = filteredItems();
  if (!items.some((item) => item.id === state.selectedId)) state.selectedId = (items[0] || {}).id || null;
  const selected = selectedItem();
  const { visible, selectedIndex } = PW.wheelWindow(items, state.selectedId, 6);
  const radius = Math.min(158, Math.max(118, ($('#wheel-stage').clientWidth || 400) * .34));
  $('#orbit-nodes').innerHTML = visible.map((item, index) => {
    const relative = selectedIndex < 0 ? index : (index - selectedIndex + visible.length) % visible.length;
    const angle = (relative / Math.max(visible.length, 1)) * Math.PI * 2 - Math.PI / 2;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius * .82;
    return `<button class="orbit-node ${item.id === state.selectedId ? 'is-selected' : ''}" type="button" data-id="${escapeHtml(item.id)}" data-label="${escapeHtml(item.name)}" aria-label="选择 ${escapeHtml(item.name)}" aria-pressed="${item.id === state.selectedId}" style="transform: translate(${x}px, ${y}px)">${ICONS[item.kind]}</button>`;
  }).join('');
  focusByDataId($('#orbit-nodes'), focusedId);
  $('#wheel-position').textContent = String(items.findIndex((item) => item.id === state.selectedId) + 1 || 0).padStart(2, '0');
  $('#wheel-total').textContent = String(items.length).padStart(2, '0');
  $('#wheel-caption').textContent = state.kind === 'project' ? '项目轨道' : state.kind === 'skill' ? '技能轨道' : 'GitHub 公开仓库';
  if (selected) {
    $('#wheel-center').dataset.id = selected.id;
    $('#center-glyph').innerHTML = ICONS[selected.kind];
    $('#center-kind').textContent = selected.kind === 'project' ? 'PROJECT' : selected.kind === 'skill' ? 'SKILL' : 'GITHUB';
    $('#center-name').textContent = selected.name;
    $('#center-stack').textContent = selected.stack.join(' · ');
  } else {
    delete $('#wheel-center').dataset.id;
    $('#center-glyph').innerHTML = state.kind === 'github' ? ICONS.github : '';
    $('#center-kind').textContent = state.kind === 'github' ? 'GITHUB' : 'EMPTY';
    $('#center-name').textContent = state.kind === 'github' ? '搜索公开项目' : '暂无内容';
    $('#center-stack').textContent = state.kind === 'github' ? '免登录 · 按 ' + GITHUB_SORT_NAMES[state.githubSort] + ' 排序' : '';
  }
}

function renderDetail() {
  const item = selectedItem();
  if (!item) {
    $('#detail-icon').innerHTML = '';
    $('#detail-kind').textContent = KIND_NAMES[state.kind];
    $('#detail-name').textContent = '未选择内容';
    $('#detail-description').textContent = state.kind === 'github'
      ? state.githubLoading ? '正在搜索 GitHub，请稍候。' : state.githubError ? 'GitHub 搜索失败，请根据错误提示重试。' : state.query.trim() ? '没有可显示的仓库，请尝试其他关键词。' : '输入关键词后，这里会显示仓库用途与提示词。'
      : '当前过滤条件下没有匹配内容，请尝试其他关键词。';
    $('#detail-tags').innerHTML = '';
    $('#detail-source').textContent = '—';
    $('#detail-markers').textContent = '—';
    $('#detail-skills').textContent = '—';
    $('#copy-button').disabled = true;
    $('#copy-button').lastChild.textContent = ' 复制项目提示词';
    $('#open-repo').hidden = true;
    $('#detail-note').textContent = '暂无可复制的项目内容。';
    return;
  }
  const isProject = item.kind === 'project';
  const isGitHub = item.kind === 'github';
  $('#detail-icon').innerHTML = ICONS[item.kind];
  $('#detail-kind').textContent = isProject ? '项目' : isGitHub ? 'GitHub' : '技能';
  $('#detail-name').textContent = item.name;
  $('#detail-description').textContent = item.description;
  $('#detail-tags').innerHTML = item.stack.map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('');
  $('#detail-source').textContent = item.source;
  $('#detail-markers').textContent = item.markers.join(' · ');
  const related = isProject ? item.skills.map((id) => SKILLS.find((skill) => skill.id === id)?.name).filter(Boolean) : [];
  $('#detail-skills').textContent = isGitHub ? 'Star ' + item.stars + ' · Fork ' + item.forks + (item.archived ? ' · 已归档' : '') : related.length ? related.join(' · ') : '独立技能包';
  $('#copy-button').disabled = false;
  $('#copy-button').lastChild.textContent = isProject ? ' 复制项目提示词' : isGitHub ? ' 复制仓库提示词' : ' 复制技能提示词';
  $('#detail-note').textContent = isProject ? '复制后可粘贴到 AI 对话，作为项目背景。' : isGitHub ? '打开仓库阅读源码与文档，或复制提示词让 AI 先了解项目。' : '复制后可粘贴到 AI 对话，让 AI 按该技能执行。';
  $('#open-repo').hidden = !isGitHub;
}

function renderStats() {
  $('#project-count').textContent = String(state.projects.length).padStart(2, '0');
  $('#skill-count').textContent = String(state.skills.length).padStart(2, '0');
  $('#relation-count').textContent = String(state.projects.reduce((sum, project) => sum + (project.skills?.length || 0), 0)).padStart(2, '0');
}

function renderAll() {
  const items = filteredItems();
  if (!items.some((item) => item.id === state.selectedId)) state.selectedId = items[0]?.id || null;
  renderStats(); renderCatalog(); renderWheel(); renderDetail();
}

function selectItem(id) {
  state.selectedId = id;
  renderAll();
  const active = [...$('#catalog-list').querySelectorAll('[data-id]')].find((item) => item.dataset.id === id);
  active?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function rotate(delta) {
  const items = currentItems().filter(matches);
  if (!items.length) return;
  const current = Math.max(0, items.findIndex((item) => item.id === state.selectedId));
  selectItem(items[(current + delta + items.length) % items.length].id);
}

function updateKindControls() {
  const isGitHub = state.kind === 'github';
  $('#search-input').placeholder = isGitHub ? '搜索 GitHub 仓库，按 Enter 搜索' : '搜索名称、用途或技术栈';
  $('#search-input').setAttribute('aria-label', isGitHub ? '搜索 GitHub 公开仓库' : '搜索项目或技能');
  $('#github-sort-control').hidden = !isGitHub;
  $('#github-sort').value = state.githubSort;
  $('#catalog-panel').setAttribute('aria-labelledby', 'tab-' + state.kind);
  document.querySelectorAll('.tab').forEach((tab) => {
    const active = tab.dataset.kind === state.kind;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
    tab.setAttribute('tabindex', active ? '0' : '-1');
  });
}

function setKind(kind) {
  clearTimeout(searchTimer);
  state.githubController?.abort();
  state.githubController = null;
  state.kind = kind;
  state.query = '';
  state.githubSeq++;
  state.githubLoading = false;
  state.githubError = '';
  if (kind === 'github') { state.repos = []; state.githubTotal = 0; state.githubPage = 1; }
  $('#search-input').value = '';
  updateKindControls();
  state.selectedId = currentItems()[0]?.id || null;
  renderAll();
}

async function copyPrompt() {
  const item = selectedItem();
  if (!item) return;
  const text = item.kind === 'project'
    ? `请先阅读以下项目背景，再根据我的需求继续协作。\n\n项目名称：${item.name}\n项目用途：${item.description}\n技术栈：${item.stack.join('、')}\n目录特征：${item.markers.join('、')}\n数据来源：${item.source}${item.demo ? '（演示资料，不代表真实代码已提供）' : ''}`
    : item.kind === 'github'
      ? `请先了解这个公开项目，再根据我的需求分析可借鉴的实现方式。\n\n仓库：${item.name}\n地址：${item.url}\n用途：${item.description}\n技术栈：${item.stack.join('、')}\nStar：${item.stars} · Fork：${item.forks}\n请阅读公开文档和源码，不要假设本地已有该项目。`
      : `请按以下技能的说明与约束执行我的任务。\n\n技能名称：${item.name}\n技能用途：${item.description}\n适用范围：${item.stack.join('、')}`;
  try {
    await navigator.clipboard.writeText(text);
    showToast('提示词已复制，可以直接粘贴到 AI 对话');
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    showToast(copied ? '提示词已复制' : '复制失败，请检查浏览器剪贴板权限');
  }
}

function openSelectedRepository() {
  const item = selectedItem();
  if (!item || item.kind !== 'github') return;
  try {
    const url = new URL(item.url);
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' || !/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/.test(url.pathname)) {
      throw new Error('invalid repository URL');
    }
    window.open(url.href, '_blank', 'noopener,noreferrer');
  } catch {
    showToast('仓库地址无效，已阻止打开');
  }
}

function importFolder(files) {
  const roots = new Map();
  for (const file of files) {
    const parts = (file.webkitRelativePath || file.name).split('/');
    if (parts.length < 2) continue;
    const root = parts[0];
    if (!roots.has(root)) roots.set(root, new Set());
    parts.slice(1).forEach((part) => roots.get(root).add(part));
  }
  if (!roots.size) { showToast('没有识别到可选的项目目录'); return; }
  const imported = [...roots.entries()].map(([name, filesSet]) => {
    const names = [...filesSet];
    const stack = names.includes('package.json') ? ['Node.js'] : names.includes('pyproject.toml') ? ['Python'] : names.includes('Cargo.toml') ? ['Rust'] : ['本地项目'];
    return { id: `local-${name}`, name, kind: 'project', description: '从本机文件夹导入的项目。当前只读取目录与文件名，用于网站展示，不会上传文件内容。', stack, markers: names.filter((entry) => /^(package\.json|pyproject\.toml|Cargo\.toml|README\.md|SKILL\.md)$/i.test(entry)).slice(0, 4), skills: [], source: '本机导入', demo: false };
  });
  state.projects = [...imported, ...PROJECTS];
  state.imported = true;
  setKind('project');
  state.selectedId = imported[0].id;
  renderAll();
  showToast(`已导入 ${imported.length} 个项目目录，文件内容未上传`);
}

document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => setKind(tab.dataset.kind)));
$('.tabs').addEventListener('keydown', (event) => {
  const tabs = [...document.querySelectorAll('.tab')];
  const current = tabs.indexOf(event.target.closest('.tab'));
  if (current < 0) return;
  let next;
  if (event.key === 'ArrowRight') next = (current + 1) % tabs.length;
  else if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = tabs.length - 1;
  else return;
  event.preventDefault();
  event.stopPropagation();
  setKind(tabs[next].dataset.kind);
  tabs[next].focus();
});
$('#catalog-list').addEventListener('click', (event) => {
  const button = event.target.closest('[data-id]');
  if (button) selectItem(button.dataset.id);
});
$('#github-suggestions').addEventListener('click', (event) => {
  const button = event.target.closest('[data-suggestion]');
  if (!button) return;
  clearTimeout(searchTimer);
  state.query = button.dataset.suggestion;
  $('#search-input').value = state.query;
  $('#search-input').focus();
  searchGitHub(1);
});
$('#orbit-nodes').addEventListener('click', (event) => {
  const button = event.target.closest('[data-id]');
  if (button) selectItem(button.dataset.id);
});
let searchTimer;
$('#search-input').addEventListener('input', (event) => {
  clearTimeout(searchTimer);
  state.query = event.target.value;
  if (state.kind === 'github') {
    state.githubSeq++;
    state.githubController?.abort();
    state.githubController = null;
    state.githubLoading = false;
    state.githubError = '';
    state.repos = [];
    state.githubTotal = 0;
    state.githubPage = 1;
    state.selectedId = null;
    renderAll();
    if (state.query.trim()) searchTimer = setTimeout(() => searchGitHub(1), 180);
  } else renderAll();
});
$('#search-input').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && state.kind === 'github') {
    event.preventDefault(); clearTimeout(searchTimer); searchGitHub(1);
  }
});
$('#prev-button').addEventListener('click', () => rotate(-1));
$('#next-button').addEventListener('click', () => rotate(1));
$('#copy-button').addEventListener('click', copyPrompt);
$('#open-repo').addEventListener('click', openSelectedRepository);
$('#github-prev').addEventListener('click', () => searchGitHub(state.githubPage - 1));
$('#github-next').addEventListener('click', () => searchGitHub(state.githubPage + 1));
$('#github-retry').addEventListener('click', () => searchGitHub(Math.max(1, state.githubPage)));
$('#github-sort').addEventListener('change', (event) => {
  clearTimeout(searchTimer);
  const sort = event.target.value;
  state.githubSort = GITHUB_SORTS.has(sort) ? sort : 'stars';
  event.target.value = state.githubSort;
  searchGitHub(1);
});
$('#github-search').addEventListener('click', () => { setKind('github'); $('#search-input').focus(); });
$('#import-button').addEventListener('click', () => $('#folder-input').click());
$('#folder-input').addEventListener('change', (event) => importFolder([...event.target.files]));
$('#wheel-stage').addEventListener('wheel', (event) => { event.preventDefault(); rotate(event.deltaY > 0 ? 1 : -1); }, { passive: false });
document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
  if (event.key === '/' && document.activeElement !== $('#search-input')) { event.preventDefault(); $('#search-input').focus(); }
  if (event.key === 'ArrowLeft') { event.preventDefault(); rotate(-1); }
  if (event.key === 'ArrowRight') { event.preventDefault(); rotate(1); }
});
window.addEventListener('resize', renderWheel);
updateKindControls();
renderAll();
