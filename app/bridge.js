'use strict';
/**
 * 统一桥接层：Electron 模式走 IPC；Edge 应用窗口（file://）模式走纯浏览器降级。
 * 降级能力如实标注：无系统级拖拽、无 OS 文件对话框、standard/full 档不可用。
 */
(function (global) {
  const PW = global.PW = global.PW || {};
  const api = global.wheelAPI;
  const isElectron = !!(api && api.isElectron);
  const LS_CONFIG = 'pw-config-v1';

  const DEFAULT_CONFIG = Object.freeze({
    schemaVersion: 1, theme: 'light', viewMode: 'mini', dock: 'top', drawer: 'expanded', fmt: 'brief',
    roots: [], maxDepth: 3, alwaysOnTop: true, autoPaste: false,
    githubEnabled: false, clipboardFallback: true
  });
  const ENGINE = Object.freeze({
    engine: 'json-memory', label: 'JSON 内存加权检索',
    chain: ['sqlite-fts5', 'sqljs', 'json-memory'],
    sqliteProbe: { available: false, reason: '浏览器模式不探测 node:sqlite' },
    note: '实际生效第 3 级；前两级未启用'
  });

  // 演示数据：合成路径，绝不含用户真实私有目录（A31）
  const DEMO_PROJECTS = [
    { id: 'demo-1', absPath: 'C:/demo/sample-vite-app', name: 'sample-vite-app',
      techStack: ['Node', 'Vite'], markers: ['package.json', 'README'], entryFiles: ['src/main.ts'],
      topTree: ['src', 'public'], readmeSummary: '演示项目：用于说明轮盘交互，不是本机真实项目。',
      description: '演示用前端应用，展示齿轮轮盘与悬浮用途提示的交互。',
      health: 'good', healthTags: ['hasReadme', 'hasEntry'], skillIds: [], source: 'demo' },
    { id: 'demo-2', absPath: 'C:/demo/sample-python-tool', name: 'sample-python-tool',
      techStack: ['Python'], markers: ['pyproject.toml'], entryFiles: ['main.py'],
      topTree: ['src', 'tests'], readmeSummary: '演示项目：用于说明 skill 引用连线。',
      description: '演示用 Python 工具，用于说明项目与 skill 的引用连线。',
      health: 'partial', healthTags: ['hasEntry'], skillIds: [], source: 'demo' },
    { id: 'demo-3', absPath: 'C:/demo/sample-rust-cli', name: 'sample-rust-cli',
      techStack: ['Rust'], markers: ['Cargo.toml', '.git'], entryFiles: [],
      topTree: ['src'], readmeSummary: '', description: '由技术特征推断：Rust 项目（未找到项目描述，建议补 README）',
      health: 'unknown', healthTags: [], skillIds: [], source: 'demo' }
  ];
  const DEMO_SKILLS = [
    { id: 'demo-s1', absPath: 'C:/demo/sample-vite-app/skills/ui-review', name: 'ui-review',
      description: '演示技能包', confidence: 0.95, referencedBy: ['demo-1'] },
    { id: 'demo-s2', absPath: 'C:/demo/sample-python-tool/skills/data-clean', name: 'data-clean',
      description: '演示技能包', confidence: 0.95, referencedBy: ['demo-2'] }
  ];
  const DEMO_EDGES = [
    { id: 'demo-e1', fromId: 'demo-1', toId: 'demo-s1', kind: 'path-containment', confidence: 0.95 },
    { id: 'demo-e2', fromId: 'demo-2', toId: 'demo-s2', kind: 'path-containment', confidence: 0.95 }
  ];
  const DEMO_INDEX = {
    version: 1, scannedAt: null, roots: [], projects: DEMO_PROJECTS, skills: DEMO_SKILLS,
    edges: DEMO_EDGES, stats: { dirsVisited: 0, writeOps: 0, execOps: 0 }, demo: true
  };

  let liteIndex = DEMO_INDEX;
  let liteConfig = null;
  let litePayloadCache = null;

  function cfg() {
    if (liteConfig) return liteConfig;
    try { liteConfig = { ...DEFAULT_CONFIG, ...JSON.parse(localStorage.getItem(LS_CONFIG) || '{}') }; }
    catch { liteConfig = { ...DEFAULT_CONFIG }; }
    return liteConfig;
  }
  function tokenize(query) {
    const s = String(query || '').toLowerCase().trim();
    const out = (s.match(/[a-z0-9_.-]{2,}/g) || []).slice();
    for (const seg of s.match(/[\u4e00-\u9fa5]+/g) || []) {
      if (seg.length === 1) out.push(seg);
      for (let i = 0; i < seg.length - 1; i++) out.push(seg.slice(i, i + 2));
    }
    return [...new Set(out)];
  }
  function hits(text, tokens) {
    const t = String(text || '').toLowerCase();
    return tokens.reduce((n, x) => n + (t.includes(x) ? 1 : 0), 0);
  }
  function searchLocal(index, query) {
    const tokens = tokenize(query);
    if (!tokens.length) return { mode: 'all', projects: index.projects, skills: index.skills, reverse: null };
    const nameById = Object.fromEntries(index.skills.map((s) => [s.id, s.name]));
    const projects = index.projects.map((p) => ({
      item: p, score: hits(p.name, tokens) * 8 + hits(p.absPath, tokens) * 3 +
        hits([p.techStack.join(' '), p.readmeSummary, p.markers.join(' '),
          p.skillIds.map((id) => nameById[id] || '').join(' ')].join(' '), tokens) * 2
    })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).map((x) => x.item);
    const skills = index.skills.map((s) => ({
      item: s, score: hits(s.name, tokens) * 8 + hits(s.description, tokens) * 4
    })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).map((x) => x.item);
    let reverse = null;
    if (/用了|引用|哪些项目|反查/i.test(query) && skills[0]) {
      const s = skills[0];
      reverse = { skill: s, projects: index.projects.filter((p) => p.skillIds.includes(s.id)) };
    }
    return { mode: 'query', projects, skills, reverse };
  }
  function unsupported(msg) {
    return Object.assign(new Error(msg), { code: 'QUERY_UNSUPPORTED' });
  }
  function demoCard(p) {
    return [
      `# 项目卡片：${p.name}`, '',
      `- 绝对路径：\`${p.absPath}\``,
      `- 用途：${p.description || '未识别'}`,
      `- 技术栈：${p.techStack.join(' / ') || '未推断'}`,
      `- 入口文件：${p.entryFiles.join(', ') || '未识别'}`,
      `- 一级目录：${p.topTree.join(', ') || '无'}`,
      `- README 摘要：${p.readmeSummary || '（无）'}`, '',
      '> 浏览器降级模式生成的演示卡片，未读取本机文件，不含可用性体检结论。'
    ].join('\n');
  }
  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', '');
    ta.style.position = 'fixed'; ta.style.left = '-9999px';
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
  function liteClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(() => true).catch(() => fallbackCopy(text));
    }
    return Promise.resolve(fallbackCopy(text));
  }

  /** 浏览器模式：用户显式选择目录，File API 只读内存，不落盘、不写用户目录。 */
  function pickDirectory() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.setAttribute('webkitdirectory', '');
      input.multiple = true;
      input.onchange = () => {
        const files = Array.from(input.files || []);
        const groups = new Map();
        for (const f of files) {
          const parts = (f.webkitRelativePath || f.name).split('/');
          if (parts.length < 2) continue;
          if (!groups.has(parts[0])) groups.set(parts[0], []);
          groups.get(parts[0]).push({ rel: parts.slice(1).join('/'), name: parts[parts.length - 1] });
        }
        const projects = [], skills = [], edges = [];
        for (const [root, list] of groups) {
          const names = list.map((x) => x.name);
          const markers = ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'README.md', '.git']
            .filter((m) => names.includes(m));
          const techStack = [];
          if (markers.includes('package.json')) techStack.push('Node');
          if (markers.includes('pyproject.toml')) techStack.push('Python');
          if (markers.includes('Cargo.toml')) techStack.push('Rust');
          const project = {
            id: 'dir-' + root, absPath: '(浏览器选择) ' + root, name: root,
            techStack, markers: markers.length ? markers : ['目录'], entryFiles: [],
            topTree: [...new Set(list.map((x) => x.rel.split('/')[0]).filter(Boolean))].slice(0, 12),
            readmeSummary: '', health: 'unknown', healthTags: [], skillIds: [], source: 'browser-pick'
          };
          projects.push(project);
          for (const x of list) {
            if (!/^SKILL\.md$/i.test(x.name)) continue;
            const skill = {
              id: 'dir-skill-' + x.rel, absPath: '(浏览器选择) ' + x.rel,
              name: x.rel.split('/').slice(-2)[0], description: '', confidence: 0.95,
              referencedBy: [project.id]
            };
            skills.push(skill); project.skillIds.push(skill.id);
            edges.push({ id: 'dir-edge-' + x.rel, fromId: project.id, toId: skill.id,
              kind: 'path-containment', confidence: 0.95 });
          }
        }
        liteIndex = { version: 1, scannedAt: new Date().toISOString(), roots: [],
          projects, skills, edges, stats: { dirsVisited: files.length, writeOps: 0, execOps: 0 },
          demo: false, browserPick: true };
        resolve(liteIndex);
      };
      input.click();
    });
  }

  const bridge = {
    isElectron,
    mode: isElectron ? 'electron' : 'edge-lite',
    pickDirectory,
    async invoke(channel, args) {
      if (isElectron) return api.invoke(channel, args);
      switch (channel) {
        case 'config:get': return { ...cfg(), engine: ENGINE, fmtDefault: 'brief', virtualizeThreshold: 100 };
        case 'config:set':
          liteConfig = { ...cfg(), ...(args || {}) };
          localStorage.setItem(LS_CONFIG, JSON.stringify(liteConfig));
          return liteConfig;
        case 'app:paths': return { dataDir: '（浏览器模式不落盘）', tempDir: '（浏览器模式）', userData: '（浏览器模式）' };
        case 'app:quit': window.close(); return true;
        case 'app:versions': return { electron: null, node: null, mode: 'edge-lite' };
        case 'index:read': return { index: liteIndex, engine: ENGINE, config: cfg() };
        case 'index:scan': return { ok: false,
          reason: '浏览器模式请在设置中点「选择文件夹」导入目录（只读内存）', index: liteIndex };
        case 'index:autodiscover': return { ok: false,
          reason: '浏览器降级模式无法自动扫描本机目录；请点「选择文件夹」导入，或改用 start.bat 启动桌面模式。',
          index: liteIndex };
        case 'index:search': return searchLocal(liteIndex, args);
        case 'payload:render': {
          const p = liteIndex.projects.find((x) => x.id === (args && args.projectId));
          if (!p) throw unsupported('未找到项目');
          const fmt = args.fmt || cfg().fmt || 'brief';
          if (fmt !== 'brief') throw unsupported('浏览器模式仅支持 brief 档；standard / full 需 Electron 模式');
          const text = demoCard(p);
          litePayloadCache = { text, tokenEstimate: Math.ceil(text.length / 4), fmt: 'brief' };
          return { ok: true, fmt: 'brief', tier: 1, tmpPath: null, text,
            tokenEstimate: litePayloadCache.tokenEstimate, truncated: false,
            truncatedReason: '', truncatedFiles: [], omittedFiles: 0, loadedFiles: [] };
        }
        case 'clipboard:write': return liteClipboard(String(args || ''));
        case 'temp:clean': return { removed: 0 };
        case 'folder:open': throw unsupported('浏览器模式无法调用系统文件管理器');
        case 'window:set-mode': case 'window:set-dock': return { ok: true, localOnly: true };
        case 'window:set-drawer': return { ok: true, localOnly: true, drawer: args };
        case 'app:pick-dir': { const idx = await pickDirectory(); return { ok: true, index: idx }; }
        default: throw unsupported(`浏览器模式未实现通道：${channel}`);
      }
    },
    send(channel, args) {
      if (isElectron) { api.send(channel, args); return; }
      if (channel === 'drag:start') {
        const text = litePayloadCache ? litePayloadCache.text : '';
        if (text) liteClipboard(text);
        if (PW.toast) PW.toast('浏览器模式不支持系统级拖拽；卡片已复制到剪贴板，请在对话窗口按 Ctrl+V。', 'warn');
      }
    },
    on(channel, cb) { return isElectron ? api.on(channel, cb) : () => {}; }
  };

  PW.bridge = bridge;
  PW.searchLocal = searchLocal;
})(window);
