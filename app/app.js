'use strict';
(function (global) {
  const PW = global.PW = global.PW || {};
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const state = PW.state = {
    index: null, config: null, engine: null, selectedId: null, payload: null,
    fmt: 'brief', theme: 'light', dock: 'right', drawer: 'expanded', viewMode: 'mini',
    mode: 'electron', wheelKind: 'project', localQuery: '',
    github: { query: '', sort: 'stars', page: 1, totalCount: 0, items: [], selectedId: null, loading: false, error: '',
      skillIds: [], skillLoading: false, skillError: '' },
    projectExport: { loading: false, error: '', result: null, projectId: null, seq: 0 },
    localAdd: { loading: false, error: '' },
    localSearchSeq: 0, githubSearchSeq: 0, payloadSeq: 0
  };
  let searchTimer = null;

  PW.toast = function (msg, kind) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.setAttribute('data-kind', kind || 'info');
    el.classList.add('is-visible');
    clearTimeout(PW.toast._timer);
    PW.toast._timer = setTimeout(() => el.classList.remove('is-visible'), 4600);
  };

  function current() {
    if (!state.index || !state.index.projects || state.selectedId === null) return null;
    return state.index.projects.find((p) => p.id === state.selectedId) || state.index.projects[0] || null;
  }
  /** v0.10：轮盘两档——项目 / 技能（技能来自扫描根里的 SKILL.md） */
  function itemsFor(kind) {
    const idx = state.index || {};
    if (kind === 'skill') return (idx.skills || []).map((s) => Object.assign({}, s, { kind: 'skill' }));
    return (idx.projects || []).map((p) => Object.assign({}, p, { kind: 'project' }));
  }
  function lookupItem(id) {
    return itemsFor('project').find((q) => q.id === id) ||
      itemsFor('skill').find((q) => q.id === id) || null;
  }
  function githubSkillId(repo) {
    return 'github:' + String(repo.fullName || repo.name || '').toLowerCase();
  }
  function isGitHubSkill(skill) {
    return !!skill && (String(skill.id || '').startsWith('github:') || isGitHubRepositoryUrl(skill.url));
  }
  function isGitHubRepositoryUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && url.hostname === 'github.com' &&
        /^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/.test(url.pathname);
    } catch { return false; }
  }
  function matchesQuery(item, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    const fields = [item.id, item.name, item.fullName, item.description, item.absPath, item.url,
      item.source, item.language, ...(item.techStack || []), ...(item.stack || []), ...(item.topics || [])];
    return fields.some((value) => String(value || '').toLowerCase().includes(q));
  }
  function filteredItems(kind) {
    return itemsFor(kind).filter((item) => matchesQuery(item, state.localQuery));
  }
  function skillText(s) {
    const location = s.url ? '仓库：' + s.url : '路径：' + s.absPath;
    return ['# skill：' + s.name, '', s.description || '（无描述）', '', location,
      '来源：' + (s.source || 'local')].join('\n');
  }
  /** 取第一句话，作为底部常驻的「它是做什么用的」 */
  function oneSentence(text) {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    if (!s || s.length < 6) return '';                 // 单个符号之类的脏数据不显示
    if (/^[>|<>:.-]+$/.test(s)) return '';
    const m = s.match(/^[^。！？.!?]{1,80}[。！？.!?]?/);
    return (m ? m[0] : s).slice(0, 80);
  }
  function renderDesc() {
    const kindEl = $('#desc-kind'), nameEl = $('#desc-name'), textEl = $('#desc-text');
    if (!kindEl || !nameEl || !textEl) return;
    const it = lookupItem(state.selectedId);
    if (!it) {
      kindEl.textContent = state.wheelKind === 'skill' ? '技能' : '项目';
      kindEl.removeAttribute('data-kind');
      nameEl.textContent = '未选择';
      textEl.textContent = '选中一个项目或技能，这里用一句话说明它是做什么用的';
      return;
    }
    kindEl.textContent = it.kind === 'skill' ? '技能' : '项目';
    kindEl.setAttribute('data-kind', it.kind);
    nameEl.textContent = it.name;
    textEl.textContent = oneSentence(it.description) ||
      (it.kind === 'skill' ? '技能包：拖到对话窗口，让 AI 直接按这个技能执行。'
        : '没写用途说明，建议在 README 首段补一句它是做什么的。');
  }
  function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    return value >= 1024 * 1024
      ? (value / (1024 * 1024)).toFixed(1) + ' MiB'
      : (value / 1024).toFixed(1) + ' KiB';
  }
  function renderProjectActions() {
    const section = $('#project-actions');
    if (!section) return;
    const show = state.wheelKind === 'project';
    const project = show ? current() : null;
    const exportState = state.projectExport;
    const activeExport = !!project && exportState.projectId === project.id;
    const button = $('#btn-export');
    const status = $('#bundle-status');
    section.hidden = !show;
    $('#fmt-select').disabled = !project;
    $('#btn-copy').disabled = !project || !state.payload;
    $('#btn-folder').disabled = !project;
    $('#drag-handle').classList.toggle('is-ready', !!project && !!state.payload);
    $('#drag-handle').setAttribute('aria-disabled', !project || !state.payload ? 'true' : 'false');
    if (!button || !status) return;
    button.disabled = !project || exportState.loading || !PW.bridge.isElectron;
    button.setAttribute('aria-busy', exportState.loading ? 'true' : 'false');
    const phase = activeExport && exportState.loading ? 'loading'
      : activeExport && exportState.error ? 'error'
        : activeExport && exportState.result ? 'success' : 'idle';
    button.dataset.state = phase;
    button.textContent = phase === 'loading' ? '正在导出…'
      : phase === 'error' ? '导出失败，重试'
        : phase === 'success' ? '项目包已导出' : '导出项目包';
    status.dataset.kind = phase === 'error' ? 'danger' : phase === 'success' ? 'success' : 'info';
    if (!PW.bridge.isElectron) status.textContent = '浏览器模式无法导出本机项目包。';
    else if (!project) status.textContent = '请先选择项目。';
    else if (phase === 'loading') status.textContent = '正在校验索引并生成源码 ZIP…';
    else if (phase === 'error') status.textContent = '导出失败：' + exportState.error;
    else if (phase === 'success') status.textContent = (exportState.result.files || []).length +
      ' 个文件 · ' + formatBytes(exportState.result.bytes) + ' · 已在文件夹打开';
    else if (exportState.loading) status.textContent = '正在导出其他项目，请稍候…';
    else status.textContent = '源码 ZIP 快照 · 导出后拖入 AI 对话栏';
  }
  function markTabs() {
    const tabs = [['#tab-projects', 'project'], ['#tab-skills', 'skill'], ['#tab-github', 'github']];
    for (const [selector, kind] of tabs) {
      const tab = $(selector);
      if (!tab) continue;
      const active = state.wheelKind === kind;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    }
  }
  function renderLocalAddControls() {
    const button = $('#btn-add-local'), status = $('#local-add-status');
    if (!button || !status) return;
    const show = state.viewMode === 'full' && state.wheelKind === 'project';
    button.hidden = !show;
    button.disabled = state.localAdd.loading || !PW.bridge.isElectron;
    button.setAttribute('aria-busy', state.localAdd.loading ? 'true' : 'false');
    button.innerHTML = state.localAdd.loading ? '正在添加…' :
      PW.icon('ri-add-line', 16) + '<span>添加本地项目</span>';
    status.textContent = state.localAdd.loading ? '选择目录后重建索引' : state.localAdd.error;
  }
  function restoreFocus(nodes, attribute, id) {
    if (!id) return;
    const target = Array.from(nodes).find((node) => node.dataset[attribute] === id);
    if (target) target.focus();
  }
  function renderLibraryCards(items) {
    const grid = $('#library-grid');
    if (!grid) return;
    const active = document.activeElement;
    const focusedId = active && active.dataset ? active.dataset.itemId : null;
    const focusedUrl = active && active.dataset ? active.dataset.repoUrl : null;
    grid.setAttribute('aria-label', state.wheelKind === 'skill' ? '技能卡片列表' : '项目卡片列表');
    grid.innerHTML = items.map((item) => {
      const github = isGitHubSkill(item);
      const icon = item.kind === 'skill' ? 'ri-links-line' : 'ri-code-box-line';
      const tags = item.kind === 'skill' ? (item.stack || item.topics || []) : (item.techStack || []);
      return `<article class="view-card ${item.id === state.selectedId ? 'is-selected' : ''}">
        <button class="view-card-select" type="button" role="option" aria-selected="${item.id === state.selectedId}"
          data-item-id="${esc(item.id)}">
          <span class="view-card-heading"><span class="view-card-icon">${PW.icon(icon, 18)}</span><strong>${esc(item.name)}</strong></span>
          <span class="view-card-purpose">用途：${esc(item.description || '未填写用途')}</span>
          <span class="view-card-path">${esc(github && item.url ? item.url : item.absPath || '路径未标注')}</span>
          <span class="view-card-stack">${esc(item.kind === 'skill' ? '技术栈 / 标签：' : '技术栈：')}${esc(tags.join(' / ') || '未标注')}</span>
          ${github ? `<span class="view-card-source">来源：${esc(item.source || 'GitHub 技能')}</span>` : ''}
        </button>
        ${github && item.url ? `<button class="view-card-link" type="button" data-repo-url="${esc(item.url)}">打开仓库</button>` : ''}
      </article>`;
    }).join('') || '<div class="library-empty">没有匹配项，请更换搜索词。</div>';
    grid.querySelectorAll('[data-item-id]').forEach((button) => button.addEventListener('click', () => selectItem(button.dataset.itemId)));
    grid.querySelectorAll('[data-repo-url]').forEach((button) => button.addEventListener('click', async () => {
      try { await PW.bridge.invoke('repo:open', button.dataset.repoUrl); }
      catch (e) { PW.toast(e.message, 'warn'); }
    }));
    restoreFocus(grid.querySelectorAll('[data-item-id]'), 'itemId', focusedId);
    restoreFocus(grid.querySelectorAll('[data-repo-url]'), 'repoUrl', focusedUrl);
  }
  function renderWheel() {
    markTabs();
    renderLocalAddControls();
    const full = state.viewMode === 'full';
    $('#wheel').hidden = full;
    $('#btn-prev').hidden = full;
    $('#btn-next').hidden = full;
    $('#library-grid').hidden = !full;
    if (state.wheelKind === 'github') { renderGitHub(); return; }
    const items = full ? filteredItems(state.wheelKind) : itemsFor(state.wheelKind);
    if (!items.some((i) => i.id === state.selectedId)) state.selectedId = (items[0] || {}).id || null;
    if (full) renderLibraryCards(items);
    else PW.wheel.render(items, state.selectedId);
    renderDesc();
    renderProjectActions();
  }
  function compactNumber(value) {
    return new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 }).format(value || 0);
  }
  function renderGitHub() {
    const g = state.github;
    const visible = g.items.filter((repo) => matchesQuery(repo, state.localQuery));
    const selected = visible.find((item) => String(item.id) === String(g.selectedId)) || null;
    if (g.selectedId && !selected) g.selectedId = null;
    const status = $('#github-status'), results = $('#github-results');
    if (!status || !results) return;
    status.textContent = g.loading ? '正在实时搜索 GitHub…' : g.error ? g.error : g.query
      ? '找到 ' + g.totalCount + ' 个公开仓库 · ' + (g.sort === 'updated' ? '最近更新' : 'Star 最多')
      : '输入关键词开始实时搜索。';
    status.setAttribute('data-kind', g.error ? 'danger' : g.loading ? 'loading' : 'info');
    $('#github-suggestions').hidden = !!g.query || g.loading || !!g.error;
    const focusedId = document.activeElement && document.activeElement.dataset
      ? document.activeElement.dataset.repoId : null;
    results.innerHTML = visible.map((repo) => `
      <button class="repo-card ${String(repo.id) === String(g.selectedId) ? 'is-selected' : ''}" type="button" data-repo-id="${esc(repo.id)}">
        <span class="repo-heading"><span class="repo-name">${PW.icon('ri-code-box-line', 17)}<strong>${esc(repo.fullName)}</strong></span>
          ${g.skillIds.includes(githubSkillId(repo)) ? '<span class="repo-skill-state">已添加技能</span>' : ''}
          ${repo.archived ? '<span class="repo-archived">已归档</span>' : ''}</span>
        <span class="repo-description">${esc(repo.description)}</span>
        <span class="repo-meta"><span>Star ${compactNumber(repo.stars)}</span><span>Fork ${compactNumber(repo.forks)}</span><span>${esc(repo.language)}</span></span>
        <span class="repo-topics">${(repo.topics || []).map((topic) => `<span>${esc(topic)}</span>`).join('')}</span>
      </button>`).join('') || (g.loading || !g.query ? '' : '<div class="repo-empty">没有找到匹配仓库，换个关键词试试。</div>');
    results.querySelectorAll('[data-repo-id]').forEach((button) => button.addEventListener('click', () => {
      g.selectedId = button.dataset.repoId;
      g.skillError = '';
      renderGitHub();
    }));
    restoreFocus(results.querySelectorAll('[data-repo-id]'), 'repoId', focusedId);
    $('#github-open').disabled = !selected;
    const skillButton = $('#github-skill-toggle'), skillStatus = $('#github-skill-status');
    const added = !!selected && g.skillIds.includes(githubSkillId(selected));
    skillButton.disabled = !selected || g.skillLoading || !PW.bridge.isElectron;
    skillButton.setAttribute('aria-busy', g.skillLoading ? 'true' : 'false');
    skillButton.textContent = g.skillLoading ? '正在更新…' : added ? '移除技能' : '添加为技能';
    skillButton.dataset.state = added ? 'added' : 'idle';
    skillStatus.textContent = g.skillLoading ? '正在更新技能库与索引…' : g.skillError
      ? g.skillError : added ? '已添加为技能，可在技能视图找到' : selected ? '可将选中仓库保存为技能引用' : '选择仓库后可添加为技能';
    skillStatus.dataset.kind = g.skillError ? 'danger' : added ? 'success' : 'info';
    const reachableTotal = Math.min(g.totalCount, 1000);
    $('#github-prev').disabled = g.loading || g.page <= 1;
    $('#github-next').disabled = g.loading || !visible.length || g.page * 12 >= reachableTotal;
    $('#github-page').textContent = '第 ' + (g.query ? g.page : 0) + ' / ' + (g.query ? Math.max(1, Math.ceil(reachableTotal / 12)) : 0) + ' 页';
  }
  async function refreshGitHubSkills() {
    if (!PW.bridge.isElectron) return;
    const result = await PW.bridge.invoke('skill:list');
    if (!result || !result.ok || !Array.isArray(result.skills)) throw new Error('技能列表读取失败');
    state.github.skillIds = result.skills.map((skill) => skill.id);
  }
  async function toggleGitHubSkill() {
    const g = state.github;
    const repo = g.items.find((item) => String(item.id) === String(g.selectedId));
    if (!repo || g.skillLoading) return;
    const id = githubSkillId(repo), added = g.skillIds.includes(id);
    g.skillLoading = true; g.skillError = '';
    renderGitHub();
    try {
      const result = await PW.bridge.invoke(added ? 'skill:remove' : 'skill:add-github', added ? id : repo);
      if (!result || !result.ok) throw new Error((result && result.message) || '技能更新失败');
      if (added && !result.removed) throw new Error('技能不存在或已被移除');
      if (result.index) state.index = result.index;
      await refreshGitHubSkills();
      PW.toast(added ? '已移除 GitHub 技能，并更新索引' : '已添加为技能，并更新索引', added ? 'info' : 'success');
    } catch (e) {
      g.skillError = e.message || String(e);
      PW.toast('技能更新失败：' + g.skillError, 'danger');
    } finally {
      g.skillLoading = false;
      renderGitHub();
    }
  }
  async function searchGitHub(query, page) {
    const text = String(query || '').trim();
    const nextPage = Math.max(1, Number(page) || 1);
    const seq = ++state.githubSearchSeq;
    state.github.query = text;
    state.localQuery = text;
    state.github.page = text ? nextPage : 1;
    state.github.selectedId = null;
    state.github.error = '';
    if (!text) {
      state.github.items = []; state.github.totalCount = 0; state.github.loading = false;
      renderGitHub(); return;
    }
    state.github.loading = true;
    renderGitHub();
    try {
      const result = await PW.bridge.invoke('github:search', {
        query: text, page: nextPage, sort: state.github.sort
      });
      if (seq !== state.githubSearchSeq || state.wheelKind !== 'github') return;
      if (!result.ok) throw new Error(result.message);
      state.github.items = result.items || [];
      state.github.totalCount = result.totalCount || 0;
      state.github.page = result.page || nextPage;
    } catch (e) {
      if (seq !== state.githubSearchSeq) return;
      state.github.error = e.message;
      state.github.items = []; state.github.totalCount = 0;
    } finally {
      if (seq === state.githubSearchSeq) state.github.loading = false;
      renderGitHub();
    }
  }
  async function switchWheel(kind) {
    if (kind === 'github' && !PW.bridge.isElectron) {
      PW.toast('GitHub 免登录搜索需要桌面版；网页版可访问已发布的站点。', 'warn');
      return;
    }
    clearTimeout(searchTimer);
    state.wheelKind = kind;
    state.localQuery = '';
    $('#search').value = '';
    ++state.localSearchSeq;
    ++state.githubSearchSeq;
    state.github.loading = false;
    state.github.skillError = '';
    document.body.setAttribute('data-wheel-kind', kind);
    const isGitHub = kind === 'github';
    renderProjectActions();
    $('.stage').hidden = isGitHub;
    $('.desc-bar').hidden = isGitHub;
    $('#github-view').hidden = !isGitHub;
    $('#search').placeholder = isGitHub ? '搜索 GitHub 公开仓库' : '搜索项目 / skill';
    $('#search').setAttribute('aria-label', isGitHub ? '搜索 GitHub 公开仓库' : '搜索当前项目或技能列表');
    $('#search-results').hidden = true;
    if (isGitHub) {
      await switchMode('full');
      try { await refreshGitHubSkills(); }
      catch (e) { state.github.skillError = e.message; }
      renderGitHub();
      await searchGitHub($('#search').value.trim(), 1);
      return;
    }
    if (kind === 'project') {
      ++state.payloadSeq; state.payload = null;
      renderWheel();
      await preparePayload();
      return;
    }
    ++state.payloadSeq; state.payload = null;
    const it = lookupItem(state.selectedId);
    PW.toast(it ? ('技能：' + it.name + '（可拖到对话窗口）')
      : '还没扫描到技能包：设置里把 ~/.workbuddy/skills 之类加进扫描根，再重建索引。');
    renderWheel();
  }
  function applyTheme(t) { document.documentElement.setAttribute('data-theme', t); }
  function applyDock(d) { document.body.setAttribute('data-dock', d); }
  function applyMode(m) { document.body.setAttribute('data-mode', m); }
  function applyDrawer(d) {
    document.body.setAttribute('data-drawer', d);
    const edge = $('#edge-handle');
    const show = state.dock === 'right' && d === 'collapsed' && state.viewMode === 'mini';
    if (edge) edge.hidden = !show;
  }
  async function setDrawer(d) {
    try { await PW.bridge.invoke('window:set-drawer', d); }
    catch (e) { PW.toast(e.message, 'warn'); }
    state.drawer = d;
    applyDrawer(d);
    renderStatus();
  }

  function renderCard() {
    const p = current();
    if (!p) {
      $('#card-title').textContent = '尚未选择项目';
      $('#card-path').textContent = '在设置中添加本地项目根目录，然后重建索引。';
      $('#card-meta').textContent = ''; $('#card-health').textContent = '';
      $('#card-desc').textContent = ''; $('#card-badges').innerHTML = ''; return;
    }
    $('#card-title').textContent = p.name;
    $('#card-badges').innerHTML = (p.techStack || []).slice(0, 3)
      .map((t) => '<span class="badge">' + esc(t) + '</span>').join('');
    $('#card-path').textContent = p.absPath;
    $('#card-desc').textContent = '用途：' + (p.description || '未识别，建议补 README');
    $('#card-meta').textContent = '特征：' + ((p.markers || []).join(' / ') || '无') +
      ' · 入口：' + ((p.entryFiles || []).join(', ') || '未识别') +
      ' · 子目录：' + ((p.topTree || []).slice(0, 6).join(', ') || '无');
    // 静态体检只在此展示，绝不进入拖拽载荷
    $('#card-health').textContent = '静态标签：' + (p.health || 'unknown') +
      ' · ' + ((p.healthTags || []).join(' / ') || '无') + ' · 仅静态推断，未执行项目代码';
  }
  function renderStatus() {
    const e = state.engine || {};
    $('#status-mode').textContent = (state.mode === 'electron'
      ? 'Electron 桌面模式' : 'Edge 应用窗口（降级）') +
      ' · ' + (state.dock === 'right' ? '右侧' : '顶部') +
      (state.dock === 'right' && state.drawer === 'collapsed' ? '（已收起）' : '');
    $('#status-engine').textContent = '索引引擎：' + (e.label || e.engine || '未知') +
      '（' + (e.engine || '—') + '）';
    const s = (state.index && state.index.stats) || {};
    $('#status-index').textContent = '项目 ' + ((state.index && state.index.projects.length) || 0) +
      ' · skill ' + ((state.index && state.index.skills.length) || 0) +
      ' · 连线 ' + ((state.index && state.index.edges.length) || 0) +
      (state.index && state.index.demo ? ' · 演示数据' : '') +
      ' · 只读扫描写操作 ' + (s.writeOps || 0);
    $('#status-unverified').textContent = PW.bridge.isElectron
      ? '纯文本拖拽 · 项目包导出后手动拖入'
      : '降级模式：仅剪贴板兜底';
  }
  let hoverTimer = null;
  function hideTooltip() {
    clearTimeout(hoverTimer);
    const t = $('#wheel-tooltip');
    if (t) t.hidden = true;
  }
  function positionTooltip(x, y) {
    const t = $('#wheel-tooltip');
    if (!t || t.hidden) return;
    const w = t.offsetWidth || 300, h = t.offsetHeight || 120;
    t.style.left = Math.max(8, Math.min(x + 14, window.innerWidth - w - 12)) + 'px';
    t.style.top = Math.max(8, Math.min(y + 16, window.innerHeight - h - 12)) + 'px';
  }
  function showTooltipFor(itemId, x, y) {
    const p = lookupItem(itemId);
    const t = $('#wheel-tooltip');
    if (!p || !t) return;
    if (p.kind === 'skill') {
      t.innerHTML = '<strong>' + esc(p.name) + '</strong>' +
        '<div class="tip-purpose">用途：' + esc(oneSentence(p.description) || '技能包，拖进对话让 AI 按它执行') + '</div>' +
        '<div class="tip-meta">' + esc(p.absPath) + '</div>' +
        '<div class="tip-tags">skill · 拖出去是 SKILL.md 文件</div>';
    } else {
      t.innerHTML = '<strong>' + esc(p.name) + '</strong>' +
        '<div class="tip-purpose">用途：' + esc(oneSentence(p.description) || '未识别用途，建议补 README') + '</div>' +
        '<div class="tip-meta">' + esc(p.absPath) + '</div>' +
        '<div class="tip-tags">技术栈：' + esc((p.techStack || []).join(' / ') || '未推断') +
        ' · 静态标签：' + esc(p.health || 'unknown') + '（仅推断，未运行项目代码）</div>';
    }
    t.hidden = false;
    positionTooltip(x, y);
  }
  /** 自动发现：桌面模式限定范围只读探测；浏览器降级模式明确提示不可用。 */
  async function autoDiscover(silent) {
    if (!PW.bridge.isElectron) {
      if (!silent) PW.toast('浏览器降级模式无法自动扫描本机目录，请用 start.bat 启动桌面模式。', 'warn');
      return;
    }
    if (!silent) PW.toast('正在自动识别本机项目（只读、限定范围）…');
    try {
      const r = await PW.bridge.invoke('index:autodiscover');
      if (r.ok) {
        // 只在生命周期内自动发现一次；用户删掉的目录不会被下次启动强行加回
        await PW.bridge.invoke('config:set', { autoDiscoverDone: true });
        $('#roots-input').value = (r.roots || []).join('\n');
        state.index = r.index;
        state.selectedId = (r.index.projects[0] || {}).id || null;
        renderAll();
        await preparePayload();
        if (!silent) PW.toast('自动发现完成：新增目录 ' + r.added + ' 个，索引项目 ' +
          r.index.projects.length + ' 个。范围：' + ((r.discovery && r.discovery.scope) || '限定范围'));
        else PW.toast('已自动识别 ' + r.added + ' 个本地项目目录（只读、限定范围），可在设置里删改。');
      } else if (!silent) PW.toast(r.reason, 'warn');
    } catch (e) {
      if (!silent) PW.toast('自动发现失败：' + e.message, 'danger');
    }
  }

  async function preparePayload() {
    const p = current();
    if (!p) return;
    const seq = ++state.payloadSeq;
    state.payload = null;
    renderProjectActions();
    $('#card-payload').textContent = '正在生成卡片…';
    try {
      const r = await PW.bridge.invoke('payload:render', { projectId: p.id, fmt: state.fmt });
      if (seq !== state.payloadSeq || state.wheelKind !== 'project' || !current() || current().id !== p.id) return;
      state.payload = r;
      $('#card-payload').textContent = '卡片就绪 · 档位 ' + r.fmt + ' · 约 ' + r.tokenEstimate +
        ' tokens' + (r.truncated ? ' · 已截断（' + r.truncatedReason + '）' : ' · 无截断');
      renderProjectActions();
    } catch (e) {
      if (seq !== state.payloadSeq) return;
      state.payload = null;
      renderProjectActions();
      $('#card-payload').textContent = '载荷不可用：' + e.message;
      PW.toast(e.message, 'warn');
    }
  }
  function pathKey(value) {
    const normalized = String(value || '').replace(/\\/g, '/').replace(/\/+$/, '');
    return /Win/i.test(navigator.platform || '') ? normalized.toLowerCase() : normalized;
  }
  function mergeRoots(roots, added) {
    const merged = [], seen = new Set();
    for (const root of [...roots, added]) {
      const key = pathKey(root);
      if (!key || seen.has(key)) continue;
      seen.add(key); merged.push(root);
    }
    return merged;
  }
  function projectFromPickedPath(index, pickedPath) {
    const root = pathKey(pickedPath);
    const projects = index.projects || [];
    const exact = projects.find((project) => pathKey(project.absPath) === root);
    if (exact) return exact;
    return projects.filter((project) => pathKey(project.absPath).startsWith(root + '/'))
      .sort((a, b) => a.absPath.length - b.absPath.length)[0] || null;
  }
  async function addLocalProject() {
    if (state.viewMode !== 'full' || state.wheelKind !== 'project' || state.localAdd.loading) return;
    state.localAdd.loading = true; state.localAdd.error = '';
    renderLocalAddControls();
    try {
      const picked = await PW.bridge.invoke('app:pick-dir');
      if (picked && picked.canceled) return;
      if (!picked || !picked.ok) throw new Error((picked && picked.message) || '未选择本地项目目录');
      if (!picked.path) {
        if (!picked.index) throw new Error('目录选择结果无效');
        state.index = picked.index;
        state.selectedId = (picked.index.projects[0] || {}).id || null;
        state.localQuery = ''; $('#search').value = '';
        renderAll(); await preparePayload();
        PW.toast('目录已导入（浏览器只读内存）。');
        return;
      }
      const roots = mergeRoots(state.config.roots || [], picked.path);
      const configured = await PW.bridge.invoke('config:set', { roots });
      if (configured) state.config = { ...state.config, ...configured };
      const scanned = await PW.bridge.invoke('index:scan', { roots, maxDepth: state.config.maxDepth || 3 });
      if (!scanned || !scanned.ok || !scanned.index) throw new Error((scanned && scanned.reason) || '索引重建失败');
      state.index = scanned.index;
      const added = projectFromPickedPath(scanned.index, picked.path);
      state.selectedId = added ? added.id : (scanned.index.projects[0] || {}).id || null;
      state.localQuery = ''; $('#search').value = '';
      $('#roots-input').value = roots.join('\n');
      renderAll(); await preparePayload();
      PW.toast(added ? '已添加并选中本地项目：' + added.name : '目录已加入，但未识别到新的项目标记');
    } catch (e) {
      state.localAdd.error = e.message || String(e);
      PW.toast('添加本地项目失败：' + state.localAdd.error + '；已保留旧索引', 'danger');
    } finally {
      state.localAdd.loading = false;
      renderLocalAddControls();
    }
  }
  async function exportProject() {
    const project = current();
    if (!project || state.wheelKind !== 'project') return;
    if (!PW.bridge.isElectron) {
      PW.toast('浏览器模式无法导出本机项目包，请使用桌面版。', 'warn');
      return;
    }
    if (state.projectExport.loading) return;
    const seq = ++state.projectExport.seq;
    state.projectExport.loading = true;
    state.projectExport.error = '';
    state.projectExport.result = null;
    state.projectExport.projectId = project.id;
    renderProjectActions();
    try {
      const result = await PW.bridge.invoke('project:export', { projectId: project.id });
      if (seq !== state.projectExport.seq) return;
      if (!result || !result.ok || !result.path) throw new Error((result && result.message) || '导出结果无效');
      state.projectExport.result = result;
      if (current() && current().id === project.id && state.wheelKind === 'project') {
        PW.toast('已在文件夹打开项目 ZIP，拖入支持附件的对话栏');
      }
    } catch (error) {
      if (seq !== state.projectExport.seq) return;
      state.projectExport.error = error.message || String(error);
      PW.toast('导出项目包失败：' + state.projectExport.error, 'danger');
    } finally {
      if (seq === state.projectExport.seq) state.projectExport.loading = false;
      renderProjectActions();
    }
  }
  async function selectProject(id) {
    state.selectedId = id;
    renderWheel();
    renderCard();
    await preparePayload();
  }
  /** 统一选择入口：项目走载荷，技能只更新轮盘与提示 */
  async function selectItem(id) {
    if (state.wheelKind === 'skill') {
      state.selectedId = id;
      renderWheel();
      const s = lookupItem(id);
      if (s) PW.toast('技能：' + s.name + (s.description ? ' · ' + s.description : '') + '（可拖到对话窗口）');
      return;
    }
    await selectProject(id);
  }
  function renderAll() {
    state.selectedId = state.selectedId || (state.index.projects[0] || {}).id || null;
    renderWheel();
    renderCard(); renderStatus();
  }

  async function switchMode(mode) {
    try { await PW.bridge.invoke('window:set-mode', mode); }
    catch (e) { PW.toast(e.message, 'warn'); }
    state.viewMode = mode; applyMode(mode);
    applyDrawer(state.drawer);
    renderWheel();
  }
  /** 放大：右栏 → 接近全屏的大面板（再点一次收回）；顶部横条 → 放大整个界面 */
  async function expandFull() {
    if (state.dock === 'right') {
      if (state.viewMode === 'full') {
        await switchMode('mini');
        await setDrawer('expanded');
        PW.toast('已收回右侧竖栏。');
        return;
      }
      await setDrawer('expanded');
      await switchMode('full');
      PW.toast('已放大到接近全屏；再点「放大」或按 Esc 收回右侧竖栏。');
    } else {
      await switchMode('full');
      PW.toast('已放大整个界面；点「收起」或按 Esc 缩回。');
    }
  }
  /** 缩小：先退出全图，右侧贴回右缘全高竖向悬浮条，顶部缩回横条 */
  async function collapseToEdge() {
    if (state.viewMode === 'full') await switchMode('mini');
    if (state.dock === 'right') {
      await setDrawer('collapsed');
      PW.toast('已缩小并贴回屏幕右缘竖向悬浮条；双击悬浮条可再次展开。');
    } else {
      PW.toast('已缩小回顶部横条。');
    }
  }
  function bind() {
    const wheelEl = $('#wheel');
    let lastWheelAt = 0;
    wheelEl.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const now = Date.now();
      if (now - lastWheelAt < 90) return;   // 节流：一次滚动只翻一格
      lastWheelAt = now;
      hideTooltip();
      PW.wheel.rotate(ev.deltaY > 0 ? 1 : -1);
    }, { passive: false });
    wheelEl.addEventListener('mouseover', (ev) => {
      const node = ev.target.closest ? ev.target.closest('.wheel-node') : null;
      if (!node) return;
      clearTimeout(hoverTimer);
      const id = node.dataset.projectId;
      hoverTimer = setTimeout(() => showTooltipFor(id, ev.clientX, ev.clientY), 450);
    });
    wheelEl.addEventListener('mousemove', (ev) => {
      const t = $('#wheel-tooltip');
      if (t && !t.hidden) positionTooltip(ev.clientX, ev.clientY);
    });
    wheelEl.addEventListener('mouseout', (ev) => {
      const node = ev.target.closest ? ev.target.closest('.wheel-node') : null;
      if (node) hideTooltip();
    });
    wheelEl.addEventListener('mouseleave', hideTooltip);
    // v0.9/v0.10：轮盘上的卡片自己就是拖拽把手（项目走载荷，技能走文本 + 剪贴板）
    wheelEl.addEventListener('dragstart', (ev) => {
      const node = ev.target && ev.target.closest ? ev.target.closest('.wheel-node') : null;
      if (!node) return;
      const p = lookupItem(node.dataset.projectId);
      if (!p) return;
      if (p.kind === 'skill') {
        // 技能按「文件形态」拖出去：直接把 SKILL.md 交给 AI 端读取
        ev.dataTransfer.effectAllowed = 'copy';
        ev.dataTransfer.setData('text/plain', skillText(p));
        PW.bridge.invoke('clipboard:write', skillText(p));
        PW.toast('技能「' + p.name + '」已按文本拖拽，并同步到剪贴板。');
        return;
      }
      if (p.id !== state.selectedId) {
        ev.preventDefault();
        selectProject(p.id);
        PW.toast('已切到「' + p.name + '」，再拖一次就能带走这张卡片。');
        return;
      }
      if (!state.payload) {
        ev.preventDefault();
        PW.toast('卡片还在生成，等一秒再拖。', 'warn');
        return;
      }
      ev.dataTransfer.effectAllowed = 'copy';
      ev.dataTransfer.setData('text/plain', state.payload.text);
      PW.bridge.invoke('clipboard:write', state.payload.text);
      PW.toast('已拖拽「' + p.name + '」的完整文本，并同步到剪贴板。');
    });
    $('#btn-autodiscover').addEventListener('click', () => autoDiscover(false));
    $('#tab-projects').addEventListener('click', () => switchWheel('project'));
    $('#tab-skills').addEventListener('click', () => switchWheel('skill'));
    $('#tab-github').addEventListener('click', () => switchWheel('github'));
    $('#github-back').addEventListener('click', () => switchWheel('project'));
    $('#github-sort').addEventListener('change', (event) => {
      state.github.sort = event.target.value;
      searchGitHub(state.github.query, 1);
    });
    $('#github-suggestions').addEventListener('click', (event) => {
      const button = event.target.closest('[data-query]');
      if (!button) return;
      $('#search').value = button.dataset.query;
      searchGitHub(button.dataset.query, 1);
    });
    $('#github-prev').addEventListener('click', () => searchGitHub(state.github.query, state.github.page - 1));
    $('#github-next').addEventListener('click', () => searchGitHub(state.github.query, state.github.page + 1));
    $('#github-open').addEventListener('click', async () => {
      const repo = state.github.items.find((item) => item.id === state.github.selectedId);
      if (!repo) return;
      try { await PW.bridge.invoke('repo:open', repo.url); }
      catch (e) { PW.toast(e.message, 'warn'); }
    });
    $('#github-skill-toggle').addEventListener('click', toggleGitHubSkill);
    $('#btn-add-local').addEventListener('click', addLocalProject);
    $('#btn-expand').addEventListener('click', expandFull);
    $('#btn-collapse').addEventListener('click', collapseToEdge);
    $('#btn-prev').addEventListener('click', () => PW.wheel.rotate(-1));
    $('#btn-next').addEventListener('click', () => PW.wheel.rotate(1));
    $('#fmt-select').addEventListener('change', (e) => {
      state.fmt = e.target.value;
      PW.bridge.invoke('config:set', { fmt: state.fmt });
      preparePayload();
    });
    $('#btn-copy').addEventListener('click', async () => {
      if (!state.payload) { PW.toast('卡片尚未就绪', 'warn'); return; }
      await PW.bridge.invoke('clipboard:write', state.payload.text);
      PW.toast('卡片已复制到剪贴板，可在对话窗口按 Ctrl+V 粘贴。');
    });
    $('#btn-folder').addEventListener('click', async () => {
      const p = current(); if (!p) return;
      try { await PW.bridge.invoke('folder:open', p.absPath); }
      catch (e) { PW.toast(e.message, 'warn'); }
    });
    $('#btn-export').addEventListener('click', exportProject);
    $('#btn-theme').addEventListener('click', async () => {
      state.theme = state.theme === 'light' ? 'deep-blue' : 'light';
      applyTheme(state.theme);
      await PW.bridge.invoke('config:set', { theme: state.theme });
      $('#btn-theme').innerHTML = PW.icon(state.theme === 'light' ? 'ri-moon-line' : 'ri-sun-line', 20);
    });
    $('#btn-dock').addEventListener('click', async () => {
      state.dock = state.dock === 'top' ? 'right' : 'top';
      applyDock(state.dock);
      const r = await PW.bridge.invoke('window:set-dock', state.dock);
      state.drawer = (r && r.drawer) || (state.dock === 'right' ? 'collapsed' : 'expanded');
      // 浏览器降级模式窗口不能缩小，收起态会变成整屏空白，故保持展开
      if (!PW.bridge.isElectron && state.dock === 'right') state.drawer = 'expanded';
      applyDrawer(state.drawer);
      $('#dock-text').textContent = state.dock === 'top' ? '切到右侧' : '切到顶部';
      renderWheel();
      renderStatus();
      PW.toast(state.dock === 'right'
        ? (PW.bridge.isElectron
          ? '已收起到右缘悬浮标识：点它/向左拖拽拉出，双击放大整个界面，Esc 再收起。'
          : '已切到右侧布局（浏览器模式窗口不缩放，保持展开）。')
        : '已切回屏幕顶部横条。');
    });
    $('#btn-drawer-open').addEventListener('click', () => setDrawer('expanded'));
    $('#btn-quit-edge').addEventListener('click', () => PW.bridge.invoke('app:quit'));

    // 悬浮标识：单击/向左拖拽拉出；双击（或点放大按钮）放大整个界面
    const edge = $('#edge-handle');
    let edgeStart = null, lastExpand = 0;
    const requestExpand = () => {
      const now = Date.now();
      if (now - lastExpand < 300) return;   // 双击按钮时避免重复触发
      lastExpand = now;
      expandFull();
    };
    edge.addEventListener('pointerdown', (ev) => {
      if (ev.target.closest && ev.target.closest('button')) return;
      edgeStart = ev.clientX;
    });
    edge.addEventListener('pointerup', (ev) => {
      if (edgeStart === null) return;
      const start = edgeStart; edgeStart = null;
      if (ev.target.closest && ev.target.closest('button')) return;
      const dx = ev.clientX - start;
      if (dx < -28 || Math.abs(dx) < 6) setDrawer('expanded');
    });
    edge.addEventListener('dblclick', requestExpand);
    $('#btn-edge-expand').addEventListener('click', requestExpand);
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        if (state.viewMode === 'full') collapseToEdge();
        else if (state.dock === 'right' && state.drawer === 'expanded') setDrawer('collapsed');
      } else if (ev.altKey && (ev.key === 'd' || ev.key === 'D')) {
        $('#btn-dock').click();
      }
    });
    $('#btn-quit').addEventListener('click', () => PW.bridge.invoke('app:quit'));
    $('#btn-settings').addEventListener('click', () => { $('#settings').hidden = !$('#settings').hidden; });
    $('#btn-settings-close').addEventListener('click', () => { $('#settings').hidden = true; });
    $('#chk-top').addEventListener('change', (e) => PW.bridge.invoke('config:set', { alwaysOnTop: e.target.checked }));
    $('#btn-clean').addEventListener('click', async () => {
      const r = await PW.bridge.invoke('temp:clean');
      PW.toast('已清理临时载荷 ' + (r.removed || 0) + ' 个。');
    });
    $('#btn-rebuild').addEventListener('click', async () => {
      const roots = $('#roots-input').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      await PW.bridge.invoke('config:set', { roots });
      PW.toast('正在只读扫描…');
      const r = await PW.bridge.invoke('index:scan', { roots, maxDepth: 3 });
      if (r.ok) {
        state.index = r.index; state.selectedId = (r.index.projects[0] || {}).id || null;
        renderAll(); await preparePayload();
        PW.toast('索引已重建：项目 ' + r.index.projects.length + ' 个，skill ' + r.index.skills.length + ' 个。');
      } else PW.toast(r.reason, 'warn');
    });
    $('#btn-pick-dir').addEventListener('click', async () => {
      try {
        const r = await PW.bridge.invoke('app:pick-dir');
        if (r && r.ok && r.path) {
          const box = $('#roots-input');
          const lines = box.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
          if (!lines.includes(r.path)) lines.push(r.path);
          box.value = lines.join('\n');
          PW.toast('已添加根目录：' + r.path + '；点「重建索引」生效。');
        } else if (r && r.index) {
          state.index = r.index; state.selectedId = (r.index.projects[0] || {}).id || null;
          renderAll(); await preparePayload();
          PW.toast('目录已导入（浏览器只读内存）。');
        }
      } catch (e) { PW.toast(e.message, 'warn'); }
    });
    $('#search').addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      const kind = state.wheelKind;
      const q = e.target.value.trim();
      state.localQuery = q;
      const localSeq = ++state.localSearchSeq;
      ++state.githubSearchSeq;
      $('#search-results').hidden = true;
      if (kind === 'github') {
        state.github.loading = false;
        state.github.error = '';
        state.github.selectedId = null;
        renderGitHub();
        if (!q) { searchGitHub('', 1); return; }
        searchTimer = setTimeout(() => {
          if (kind === state.wheelKind) searchGitHub(q, 1);
        }, 180);
        return;
      }
      if (state.viewMode === 'full') { renderWheel(); return; }
      if (!q) { renderWheel(); return; }
      searchTimer = setTimeout(async () => {
        if (kind !== state.wheelKind || localSeq !== state.localSearchSeq) return;
        const r = await PW.bridge.invoke('index:search', q);
        if (kind !== state.wheelKind || localSeq !== state.localSearchSeq) return;
        const box = $('#search-results');
        const resultButton = (item, itemKind) => '<button class="result-item" type="button" data-id="' +
          esc(item.id) + '" data-kind="' + itemKind + '">' + esc(item.name) +
          '<small>' + esc(itemKind === 'project' ? item.absPath : 'skill') + '</small></button>';
        let html = '';
        if (r.reverse) html += '<div class="result-group">反查「' + esc(r.reverse.skill.name) +
          '」被 ' + r.reverse.projects.length + ' 个项目引用</div>';
        for (const p of r.projects.slice(0, 6)) html += resultButton(p, 'project');
        for (const s of r.skills.slice(0, 4)) html += resultButton(s, 'skill');
        box.innerHTML = html || '<div class="result-empty">无匹配项目或 skill</div>';
        box.hidden = false;
        box.querySelectorAll('[data-id]').forEach((b) => b.addEventListener('click', async () => {
          box.hidden = true;
          if (b.dataset.kind === 'project') {
            if (state.wheelKind !== 'project') await switchWheel('project');
            await selectProject(b.dataset.id);
          } else {
            if (state.wheelKind !== 'skill') await switchWheel('skill');
            state.selectedId = b.dataset.id;
            renderWheel();
          }
        }));
        const matched = (kind === 'skill' ? r.skills : r.projects)
          .map((item) => Object.assign({}, item, { kind }));
        PW.wheel.render(matched.length ? matched : itemsFor(kind), state.selectedId);
        renderProjectActions();
      }, 60);
    });
    $('#drag-handle').addEventListener('dragstart', (ev) => {
      const p = current();
      if (!p || !state.payload) { ev.preventDefault(); PW.toast('请先选择项目并等待卡片就绪', 'warn'); return; }
      ev.dataTransfer.effectAllowed = 'copy';
      ev.dataTransfer.setData('text/plain', state.payload.text);
      PW.bridge.invoke('clipboard:write', state.payload.text);
      PW.toast('已拖拽完整文本，并同步到剪贴板；不会生成文件附件。');
    });
    $('#drag-handle').addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      ev.preventDefault();
      if (state.payload) PW.bridge.invoke('clipboard:write', state.payload.text)
        .then(() => PW.toast('卡片已复制到剪贴板。'));
    });
  }

  function verifyFullLibrary() {
    const saved = {
      index: state.index, selectedId: state.selectedId, wheelKind: state.wheelKind,
      viewMode: state.viewMode, localQuery: state.localQuery, github: state.github,
      stageHidden: $('.stage').hidden, bodyMode: document.body.getAttribute('data-mode')
    };
    const project = { id: 'self-project', name: '自检项目', kind: 'project', description: '验证全屏项目卡片',
      absPath: 'C:/self/project', techStack: ['Node'] };
    const skill = { id: 'github:self/skill', name: 'self/skill', kind: 'skill', description: '验证全屏技能卡片',
      url: 'https://github.com/self/skill', source: 'GitHub 技能', stack: ['JavaScript'], topics: ['self-test'] };
    const repo = { id: 'self/repo', fullName: 'self/repo', description: '验证 GitHub 卡片', url: 'https://github.com/self/repo',
      stars: 1, forks: 0, language: 'JavaScript', topics: ['self-test'] };
    const ready = { fullLibraryReady: false, addLocalReady: false, githubSkillReady: false };
    try {
      state.viewMode = 'full'; state.localQuery = ''; state.wheelKind = 'project';
      applyMode('full');
      state.index = { ...(saved.index || {}), projects: [project], skills: [skill] };
      state.selectedId = project.id;
      renderWheel();
      const cardsReady = () => $('#library-grid').querySelectorAll('.view-card').length === 1 &&
        !$('#library-grid').hidden && $('#wheel').hidden && $('#btn-prev').hidden && $('#btn-next').hidden &&
        getComputedStyle($('#library-grid')).display === 'grid';
      const sameRoot = /Win/i.test(navigator.platform || '') ? 'c:/self/ROOT' : 'C:/Self/root';
      const rootsReady = mergeRoots(['C:/Self/root', 'C:/Self/root/'], sameRoot).length === 1 &&
        mergeRoots(['C:/Self/root'], 'C:/Self/new').length === 2;
      ready.addLocalReady = !!$('#btn-add-local') && !$('#btn-add-local').hidden &&
        getComputedStyle($('#btn-add-local')).display !== 'none' && rootsReady;
      const projectReady = cardsReady();
      state.wheelKind = 'skill'; state.selectedId = skill.id; renderWheel();
      const skillReady = cardsReady() && !!$('#library-grid [data-repo-url]');
      state.wheelKind = 'github'; state.github = { ...saved.github, query: 'self', items: [repo],
        selectedId: repo.id, skillIds: [], skillLoading: false, skillError: '' };
      $('.stage').hidden = true; renderWheel();
      const githubReady = $('#github-results').querySelectorAll('.repo-card').length === 1 &&
        $('#wheel').hidden && $('#btn-prev').hidden && $('#btn-next').hidden &&
        $('#tab-skills').getBoundingClientRect().width > 0 && !$('.stage').contains($('#tab-skills'));
      const addLabel = $('#github-skill-toggle').textContent.includes('添加为技能');
      state.github.skillIds = [githubSkillId(repo)]; renderGitHub();
      const removeLabel = $('#github-skill-toggle').textContent.includes('移除技能');
      state.github = { ...saved.github, query: 'numeric', items: [{ ...repo, id: 42 }],
        selectedId: null, skillIds: [], skillLoading: false, skillError: '' };
      renderGitHub();
      $('#github-results .repo-card').click();
      const numericSelectionReady = state.github.selectedId === '42' && !$('#github-open').disabled;
      ready.fullLibraryReady = projectReady && skillReady && githubReady;
      ready.githubSkillReady = addLabel && removeLabel && numericSelectionReady && !!$('#github-skill-status');
    } catch { ready.fullLibraryReady = false; ready.addLocalReady = false; ready.githubSkillReady = false; }
    finally {
      Object.assign(state, saved);
      applyMode(saved.bodyMode || saved.viewMode);
      $('.stage').hidden = saved.stageHidden;
      renderAll();
    }
    return ready;
  }
  function verifyCompactWheel() {
    const saved = {
      index: state.index, selectedId: state.selectedId, dock: state.dock,
      viewMode: state.viewMode, bodyDock: document.body.getAttribute('data-dock'),
      bodyMode: document.body.getAttribute('data-mode')
    };
    try {
      state.dock = 'top'; state.viewMode = 'mini';
      document.body.setAttribute('data-dock', 'top');
      document.body.setAttribute('data-mode', 'mini');
      state.index = { ...(saved.index || {}), projects: Array.from({ length: 12 }, (_, i) => ({
        id: 'compact-' + i, name: 'compact-' + i, kind: 'project', description: '横版回归',
        absPath: 'C:/compact/' + i, techStack: []
      })) };
      state.selectedId = 'compact-5';
      renderWheel();
      const nodes = [...document.querySelectorAll('.wheel-node')];
      const arrows = [...document.querySelectorAll('.stage-arrow')];
      const tabs = document.querySelector('.stage-tabs');
      const stage = document.querySelector('.stage');
      const rect = (element) => element.getBoundingClientRect();
      const overlaps = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
      const stageRect = rect(stage);
      return nodes.length === 5 && getComputedStyle(stage).display === 'grid' &&
        arrows.every((arrow) => getComputedStyle(arrow.querySelector('.pw-icon')).transform === 'none') &&
        nodes.every((node) => {
          const r = rect(node);
          return r.left >= stageRect.left && r.right <= stageRect.right &&
            r.top >= stageRect.top && r.bottom <= stageRect.bottom &&
            !overlaps(r, rect(tabs)) && arrows.every((arrow) => !overlaps(r, rect(arrow)));
        });
    } catch { return false; }
    finally {
      Object.assign(state, saved);
      document.body.setAttribute('data-dock', saved.bodyDock);
      document.body.setAttribute('data-mode', saved.bodyMode);
      renderAll();
    }
  }
  PW.selfTest = function () {
    const readiness = verifyFullLibrary();
    const checks = {
      iconsMounted: !!document.querySelector('.pw-sprite symbol'),
      splitRailsReady: !!document.querySelector('.rail-left') && !!document.querySelector('.rail-right'),
      compactWheelReady: verifyCompactWheel(),
      domReady: ['#wheel', '#card', '#search', '#drag-handle']
        .every((s) => !!$(s)),
      bridgeReady: !!PW.bridge,
      indexLoaded: !!(state.index && state.index.projects),
      themeTokens: !!getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
      wheelReady: !!PW.wheel,
      noEmojiInUi: !/[\u{1F300}-\u{1F9FF}]/u.test(document.body.innerText || ''),
      tooltipReady: !!$('#wheel-tooltip'),
      descReady: !!$('#desc-text') && !!$('#desc-kind'),
      tabsReady: !!$('#tab-projects') && !!$('#tab-skills') && !!$('#tab-github'),
      githubReady: !!$('#github-view') && !!$('#github-results') && !!$('#github-open') && !!$('#github-back'),
      githubSortReady: !!$('#github-sort') && !!$('#github-suggestions'),
      fullLibraryReady: readiness.fullLibraryReady,
      addLocalReady: readiness.addLocalReady,
      githubSkillReady: readiness.githubSkillReady,
      projectActionsVisible: !!$('#project-actions') && !$('#project-actions').hidden &&
        (state.dock === 'top' ? ['#btn-export'] :
          ['#fmt-select', '#btn-copy', '#btn-folder', '#btn-export', '#drag-handle'])
          .every((s) => !!$(s) && getComputedStyle($(s)).display !== 'none'),
      projectExportReady: !!$('#btn-export') && $('#btn-export').textContent.trim() === '导出项目包' &&
        getComputedStyle($('#btn-export')).display !== 'none',
      autodiscoverReady: !!$('#btn-autodiscover'),
      purposeReady: !!$('#card-desc'),
      wheelNodesTagged: Array.from(document.querySelectorAll('.wheel-node'))
        .every((n) => !!n.dataset.projectId),
      edgeHandleReady: !!$('#edge-handle'),
      drawerOpenReady: !!$('#btn-drawer-open'),
      quitEdgeReady: !!$('#btn-quit-edge'),
      dockLabelReady: !!$('#dock-text'),
      edgeExpandReady: !!$('#btn-edge-expand'),
      expandLabelReady: !!$('#btn-expand') && /放大/.test($('#btn-expand').getAttribute('aria-label') || ''),
      collapseLabelReady: !!$('#btn-collapse') && /收起/.test($('#btn-collapse').getAttribute('aria-label') || '')
    };
    return { ok: Object.values(checks).every(Boolean), checks, mode: PW.bridge.mode,
      engine: state.engine && state.engine.engine };
  };

  async function boot() {
    try {
      PW.mountIcons(document);
      const cfg = await PW.bridge.invoke('config:get');
      state.config = cfg; state.engine = cfg.engine;
      state.fmt = cfg.fmt || 'brief'; state.theme = cfg.theme || 'light';
      state.dock = cfg.dock || 'top'; state.mode = PW.bridge.mode;
      state.drawer = cfg.drawer || 'expanded';
      applyTheme(state.theme); applyDock(state.dock); applyDrawer(state.drawer); applyMode('mini');
      $('#dock-text').textContent = state.dock === 'top' ? '切到右侧' : '切到顶部';
      $('#fmt-select').value = state.fmt;
        $('#chk-top').checked = !!cfg.alwaysOnTop;
      $('#roots-input').value = (cfg.roots || []).join('\n');
      $('#btn-theme').innerHTML = PW.icon(state.theme === 'light' ? 'ri-moon-line' : 'ri-sun-line', 20);
      const rd = await PW.bridge.invoke('index:read');
      state.index = rd.index;
      if (rd.engine) state.engine = rd.engine;
      if (rd.ok === false) PW.toast(rd.message, 'danger');
      PW.wheel.init($('#wheel'), selectItem);
      renderAll();
      bind();
      await preparePayload();
      const paths = await PW.bridge.invoke('app:paths');
      $('#engine-detail').textContent = '索引引擎：' + (state.engine.engine || '—') +
        ' · 数据目录：' + paths.dataDir;
      $('#settings-note').textContent = PW.bridge.isElectron
        ? '自动发现仅探测主目录顶层与常见项目父目录的一级子目录，严格只读、不递归全盘；可在上方文本框删除不需要的目录。'
        : '当前为浏览器降级模式：仅支持演示数据/选择文件夹导入与 brief 卡片，无系统级拖拽，也无法自动发现本机项目。';
      // 生命周期内自动发现一次（首次启动 / 老版本升级），之后由设置里的按钮手动重跑
      if (PW.bridge.isElectron &&
        (!state.config.autoDiscoverDone || !(state.index.projects || []).length)) {
        await autoDiscover(true);
      }
    } catch (e) {
      PW.toast('启动失败：' + e.message, 'danger');
      const el = $('#card-payload');
      if (el) el.textContent = '启动失败：' + e.message;
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);
