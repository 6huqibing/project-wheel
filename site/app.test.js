'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const githubSearch = require('./github-search');
const { wheelWindow } = require('./wheel-window');

const SITE = __dirname;
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const decode = (text) => text.replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[name]));

class ClassList {
  constructor(element) { this.element = element; }
  get values() { return new Set((this.element.getAttribute('class') || '').split(/\s+/).filter(Boolean)); }
  add(name) { const values = this.values; values.add(name); this.element.setAttribute('class', [...values].join(' ')); }
  remove(name) { const values = this.values; values.delete(name); this.element.setAttribute('class', [...values].join(' ')); }
  contains(name) { return this.values.has(name); }
  toggle(name, force) {
    const enabled = force === undefined ? !this.contains(name) : force;
    if (enabled) this.add(name); else this.remove(name);
    return enabled;
  }
}

class TextNode {
  constructor(text) { this.textContent = text; this.parentNode = null; }
  get textContent() { return this.text; }
  set textContent(value) { this.text = String(value); }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }
}

class Element {
  constructor(tagName, document) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = document;
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.dataset = {};
    this.style = {};
    this.listeners = new Map();
    this.classList = new ClassList(this);
    this.clientWidth = 400;
  }
  get id() { return this.getAttribute('id') || ''; }
  set id(value) { this.setAttribute('id', value); }
  get className() { return this.getAttribute('class') || ''; }
  get firstChild() { return this.children[0] || null; }
  get lastChild() { return this.children[this.children.length - 1] || null; }
  get textContent() { return this.children.map((child) => child.textContent).join(''); }
  set textContent(value) { this.replaceChildren(new TextNode(String(value))); }
  get innerHTML() { return this.children.map((child) => child.textContent).join(''); }
  set innerHTML(html) {
    if (this.ownerDocument.activeElement?.isWithin(this)) this.ownerDocument.activeElement = this.ownerDocument.body;
    this.replaceChildren(...parseFragment(String(html), this.ownerDocument));
  }
  get disabled() { return this.hasAttribute('disabled'); }
  set disabled(value) { if (value) this.setAttribute('disabled', ''); else this.removeAttribute('disabled'); }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(value) { if (value) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }
  get value() { return this.hasAttribute('value') ? this.getAttribute('value') : ''; }
  set value(value) { this.setAttribute('value', String(value)); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  replaceChildren(...children) {
    this.children.forEach((child) => { child.parentNode = null; });
    this.children = [];
    children.forEach((child) => this.appendChild(child));
  }
  appendChild(child) {
    if (child.parentNode) child.remove();
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }
  isWithin(ancestor) {
    for (let node = this; node; node = node.parentNode) if (node === ancestor) return true;
    return false;
  }
  matches(selector) {
    const match = selector.trim().match(/^(?:([a-z][\w-]*))?(?:#([\w-]+))?(?:\.([\w-]+))?(?:\[([\w-]+)(?:=(["'])(.*?)\5)?\])?$/i);
    if (!match) return false;
    const [, tag, id, className, attribute, , value] = match;
    if (tag && this.tagName !== tag.toUpperCase()) return false;
    if (id && this.id !== id) return false;
    if (className && !this.classList.contains(className)) return false;
    if (attribute && !this.hasAttribute(attribute)) return false;
    if (value !== undefined && this.getAttribute(attribute)?.replace(/\\\//g, '/') !== value) return false;
    return true;
  }
  closest(selector) {
    for (let node = this; node; node = node.parentNode) if (node.matches?.(selector)) return node;
    return null;
  }
  querySelectorAll(selector) {
    const descendants = [];
    const visit = (node) => node.children?.forEach((child) => {
      if (child instanceof Element) {
        if (child.matches(selector)) descendants.push(child);
        visit(child);
      }
    });
    visit(this);
    return descendants;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  dispatchEvent(event) {
    event.target ||= this;
    event.currentTarget = this;
    event.preventDefault ||= () => { event.defaultPrevented = true; };
    event.stopPropagation ||= () => { event.propagationStopped = true; };
    for (let node = this; node && !event.propagationStopped; node = node.parentNode) {
      event.currentTarget = node;
      for (const listener of node.listeners.get(event.type) || []) listener(event);
    }
    return !event.defaultPrevented;
  }
  focus() { this.ownerDocument.activeElement = this; }
  scrollIntoView() {}
  click() { this.focus(); this.dispatchEvent({ type: 'click' }); }
}

function parseFragment(html, document) {
  const roots = [];
  const stack = [roots];
  const tokens = String(html).match(/<\/?[a-z][^>]*>|[^<]+/gi) || [];
  for (const token of tokens) {
    if (token.startsWith('</')) { if (stack.length > 1) stack.pop(); continue; }
    if (token.startsWith('<')) {
      const match = token.match(/^<([a-z][\w-]*)([^>]*)>/i);
      if (!match) continue;
      const element = new Element(match[1], document);
      for (const attr of match[2].matchAll(/([:\w-]+)(?:="([^"]*)")?/g)) element.setAttribute(attr[1], decode(attr[2] || ''));
      for (const attr of element.attributes) {
        if (attr[0].startsWith('data-')) element.dataset[attr[0].slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = attr[1];
      }
      stack[stack.length - 1].push(element);
      if (!VOID_TAGS.has(match[1].toLowerCase()) && !token.endsWith('/>')) stack.push(element.children);
    } else {
      stack[stack.length - 1].push(new TextNode(decode(token)));
    }
  }
  const linkParents = (node) => node.children?.forEach((child) => {
    child.parentNode = node;
    linkParents(child);
  });
  roots.forEach(linkParents);
  return roots;
}

function createDocument(html) {
  const document = new Element('document', null);
  document.ownerDocument = document;
  document.body = null;
  document.activeElement = null;
  const roots = parseFragment(html, document);
  roots.forEach((node) => document.appendChild(node));
  document.body = document.querySelector('body');
  document.activeElement = document.body;
  document.createElement = (tag) => new Element(tag, document);
  document.execCommand = () => true;
  document.CSS = { escape: (value) => String(value).replace(/[^a-zA-Z0-9_-]/g, '\\$&') };
  return document;
}

function loadApp(searchRepositories = async () => ({ items: [], totalCount: 0, page: 1 })) {
  const document = createDocument(fs.readFileSync(path.join(SITE, 'index.html'), 'utf8'));
  const timers = new Map();
  let timerId = 0;
  const windowListeners = new Map();
  const clipboard = [];
  const context = vm.createContext({
    document,
    navigator: { clipboard: { writeText: async (text) => clipboard.push(text) } },
    CSS: document.CSS,
    URL,
    AbortController,
    PW: { ...githubSearch, wheelWindow, searchRepositories },
    window: {
      addEventListener: (type, listener) => windowListeners.set(type, listener),
      open: () => {}
    },
    setTimeout: (callback) => { const id = ++timerId; timers.set(id, callback); return id; },
    clearTimeout: (id) => timers.delete(id)
  });
  const source = fs.readFileSync(path.join(SITE, 'app.js'), 'utf8');
  vm.runInContext(source + '\n;globalThis.testApi = { state, setKind, selectItem, rotate, searchGitHub, copyPrompt, importFolder, renderAll };', context);
  return {
    context, document, clipboard,
    api: context.testApi,
    runTimers: () => { const pending = [...timers.values()]; timers.clear(); pending.forEach((callback) => callback()); },
    resize: () => windowListeners.get('resize')?.()
  };
}

function input(app, value) {
  const field = app.document.querySelector('#search-input');
  field.value = value;
  field.dispatchEvent({ type: 'input' });
}
function key(app, target, value) {
  const event = { type: 'keydown', key: value };
  target.dispatchEvent(event);
  return event;
}
function repository(id = 'owner/repo') {
  return { id, name: id, kind: 'github', description: '公开仓库用途', stack: ['JavaScript'], markers: ['Star 1'], skills: [], source: 'GitHub', url: 'https://github.com/' + id, stars: 1, forks: 0 };
}

test('empty filtered catalogs clear stale details and make copy/open unavailable', async () => {
  const app = loadApp();
  app.api.selectItem('data-dashboard');
  input(app, 'no-such-project');
  assert.equal(app.api.state.selectedId, null);
  assert.equal(app.document.querySelector('#wheel-total').textContent, '00');
  assert.equal(app.document.querySelector('#detail-description').textContent.includes('业务指标'), false);
  assert.equal(app.document.querySelector('#copy-button').disabled, true);
  assert.equal(app.document.querySelector('#open-repo').hidden, true);
  await app.api.copyPrompt();
  assert.deepEqual(app.clipboard, []);
});

test('selection and copied content come only from the current filtered list', async () => {
  const app = loadApp();
  app.api.selectItem('data-dashboard');
  input(app, '漫剧');
  assert.equal(app.api.state.selectedId, 'manga-drama');
  assert.equal(app.document.querySelector('#detail-name').textContent, 'AI 漫剧工作台');
  await app.api.copyPrompt();
  assert.match(app.clipboard[0], /AI 漫剧工作台/);
  assert.doesNotMatch(app.clipboard[0], /数据看板/);
});

test('catalog and wheel keyboard selection restores focus by data-id after redraw', () => {
  const app = loadApp();
  const catalog = app.document.querySelector('.catalog-item[data-id="project-wheel"]');
  catalog.focus();
  catalog.dispatchEvent({ type: 'click' });
  assert.equal(app.document.activeElement.dataset.id, 'project-wheel');
  assert.equal(app.document.activeElement.classList.contains('catalog-item'), true);
  const orbit = app.document.querySelector('.orbit-node[data-id="project-wheel"]');
  orbit.focus();
  orbit.dispatchEvent({ type: 'click' });
  assert.equal(app.document.activeElement.dataset.id, 'project-wheel');
  app.resize();
  assert.equal(app.document.activeElement.dataset.id, 'project-wheel');
});

test('tabs implement roving focus keyboard navigation and dynamic panel/list names', () => {
  const app = loadApp();
  const tabs = () => [...app.document.querySelectorAll('.tab')];
  assert.deepEqual(tabs().map((tab) => tab.getAttribute('tabindex') || tab.tabIndex), ['0', '-1', '-1']);
  assert.equal(tabs()[0].getAttribute('aria-controls'), 'catalog-panel');
  assert.equal(app.document.querySelector('[role="tabpanel"]').getAttribute('aria-labelledby'), 'tab-project');
  assert.equal(app.document.querySelector('#catalog-list').getAttribute('aria-label'), '项目列表');
  const right = key(app, tabs()[0], 'ArrowRight');
  assert.equal(right.defaultPrevented, true);
  assert.equal(app.api.state.kind, 'skill');
  assert.equal(app.document.activeElement.dataset.kind, 'skill');
  assert.equal(app.document.querySelector('#catalog-list').getAttribute('aria-label'), '技能列表');
  assert.equal(app.document.querySelector('[role="tabpanel"]').getAttribute('aria-labelledby'), 'tab-skill');
  key(app, tabs()[1], 'End');
  assert.equal(app.api.state.kind, 'github');
  assert.equal(app.document.querySelector('#search-input').getAttribute('aria-label'), '搜索 GitHub 公开仓库');
  key(app, tabs()[2], 'Home');
  assert.equal(app.api.state.kind, 'project');
});

test('wheel arrow keys rotate without changing the active tab', () => {
  const app = loadApp();
  const node = app.document.querySelector('.orbit-node[data-id="project-wheel"]');
  node.focus();
  let receivedKey;
  app.document.addEventListener('keydown', (event) => { receivedKey = event.key; });
  key(app, node, 'ArrowRight');
  assert.equal(receivedKey, 'ArrowRight');
  assert.equal(app.api.state.kind, 'project');
  assert.equal(app.api.state.selectedId, 'manga-drama');
});

test('realtime GitHub search aborts the previous request', () => {
  const signals = [];
  const app = loadApp((_query, options) => {
    signals.push(options.signal);
    return new Promise(() => {});
  });
  app.api.setKind('github');
  app.api.state.query = 'old';
  app.api.searchGitHub(1);
  app.api.state.query = 'new';
  app.api.searchGitHub(1);
  assert.equal(signals.length, 2);
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);
});

test('GitHub empty query exposes three accessible suggestions that search immediately', async () => {
  const requests = [];
  const app = loadApp(async (query, options) => {
    requests.push({ query, sort: options.sort, page: options.page });
    return { items: [repository()], totalCount: 1, page: options.page };
  });
  app.api.setKind('github');
  input(app, '   ');
  app.runTimers();
  const suggestionGroup = app.document.querySelector('#github-suggestions');
  const suggestions = [...suggestionGroup.querySelectorAll('[data-suggestion]')];
  assert.deepEqual(suggestions.map((button) => button.textContent), ['markdown editor', 'AI agent', 'CLI tool']);
  assert.equal(requests.length, 0);
  const group = app.document.querySelector('#github-suggestions');
  assert.ok(group);
  assert.equal(group.hidden, false);
  assert.equal(group.getAttribute('aria-label'), '搜索建议');
  for (const button of suggestions) {
    assert.equal(button.getAttribute('type'), 'button');
    assert.equal(button.getAttribute('aria-label'), '搜索 ' + button.textContent);
  }
  suggestions[1].click();
  assert.equal(app.document.querySelector('#search-input').value, 'AI agent');
  assert.equal(app.api.state.query, 'AI agent');
  assert.equal(app.api.state.githubPage, 1);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0], { query: 'AI agent', sort: 'stars', page: 1 });
  await new Promise((resolve) => setImmediate(resolve));
});

test('switching GitHub sort aborts the old search and requests page one with the selected sort', async () => {
  const requests = [];
  const app = loadApp((_query, options) => {
    requests.push({ sort: options.sort, page: options.page, signal: options.signal });
    return new Promise(() => {});
  });
  app.api.setKind('github');
  input(app, 'agent');
  app.api.searchGitHub(3);
  const sort = app.document.querySelector('#github-sort');
  assert.ok(sort, 'GitHub sort control must exist');
  assert.equal(sort.getAttribute('aria-label'), 'GitHub 排序方式');
  sort.value = 'updated';
  sort.dispatchEvent({ type: 'change' });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].page, 3);
  assert.equal(requests[0].signal.aborted, true);
  assert.deepEqual({ sort: requests[1].sort, page: requests[1].page }, { sort: 'updated', page: 1 });
  assert.equal(requests[1].signal.aborted, false);
  assert.match(app.document.querySelector('#catalog-status').textContent, /最近更新/);
  assert.match(app.document.querySelector('#center-stack').textContent, /最近更新/);
  sort.value = 'invalid-injected-value';
  sort.dispatchEvent({ type: 'change' });
  assert.deepEqual({ sort: requests[2].sort, page: requests[2].page }, { sort: 'stars', page: 1 });
  assert.equal(sort.value, 'stars');
});

test('GitHub distinguishes blank loading rate-limit and zero-result states with retry', async () => {
  let calls = 0;
  let rejectSearch;
  const app = loadApp(() => {
    calls++;
    if (calls === 1) return new Promise((_, reject) => { rejectSearch = reject; });
    return Promise.resolve({ items: [], totalCount: 0, page: 1 });
  });
  app.api.setKind('github');
  input(app, '   ');
  app.runTimers();
  assert.equal(calls, 0);
  assert.equal(app.document.querySelector('#github-pager').hidden, true);
  assert.match(app.document.querySelector('.empty-state').textContent, /输入关键词/);
  input(app, 'agent');
  const pending = app.api.searchGitHub(1);
  assert.equal(app.api.state.githubLoading, true);
  assert.match(app.document.querySelector('.empty-state').textContent, /正在搜索/);
  assert.equal(app.document.querySelector('#copy-button').disabled, true);
  rejectSearch(new Error('GitHub 免登录搜索已达到频率上限'));
  await pending;
  assert.match(app.document.querySelector('.empty-state').textContent, /搜索失败/);
  assert.match(app.document.querySelector('#github-feedback').textContent, /频率上限/);
  assert.equal(app.document.querySelector('#github-feedback').hidden, false);
  const retry = app.document.querySelector('#github-retry');
  assert.ok(retry);
  retry.click();
  assert.equal(calls, 2);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(app.api.state.githubLoading, false);
  assert.equal(app.api.state.githubError, '');
  assert.match(app.document.querySelector('.empty-state').textContent, /没有找到匹配仓库/);
  assert.doesNotMatch(app.document.querySelector('.empty-state').textContent, /正在搜索|频率上限|输入关键词/);
});

test('GitHub pagination is capped at min(totalCount, 1000)', async () => {
  let totalCount = 2000;
  const app = loadApp(async (_query, options) => ({ items: totalCount ? [repository()] : [], totalCount, page: options.page }));
  app.api.setKind('github');
  app.api.state.query = 'agent';
  await app.api.searchGitHub(34);
  assert.equal(app.document.querySelector('#github-next').disabled, true, 'page 34 must end a 2000-result search');
  assert.match(app.document.querySelector('#github-page').textContent, /34/);
  assert.equal(app.document.querySelector('#copy-button').disabled, false);
  assert.equal(app.document.querySelector('#open-repo').hidden, false);
  totalCount = 0;
  await app.api.searchGitHub(1);
  assert.equal(app.api.state.selectedId, null);
  assert.equal(app.document.querySelector('#copy-button').disabled, true);
  assert.equal(app.document.querySelector('#open-repo').hidden, true);
  totalCount = 1000;
  await app.api.searchGitHub(33);
  assert.equal(app.document.querySelector('#github-next').disabled, false, 'page 34 must remain reachable for 1000 results');
  totalCount = 1001;
  await app.api.searchGitHub(33);
  assert.equal(app.document.querySelector('#github-next').disabled, false, 'the capped search must still reach page 34');
  await app.api.searchGitHub(34);
  assert.equal(app.document.querySelector('#github-next').disabled, true, 'page 34 must end a 1001-result search');
});

test('folder import returns all kind controls and placeholder to project mode', () => {
  const app = loadApp();
  app.api.setKind('github');
  app.api.importFolder([{ name: 'index.js', webkitRelativePath: 'my-app/index.js' }]);
  assert.equal(app.api.state.kind, 'project');
  assert.equal(app.document.querySelector('#search-input').placeholder, '搜索名称、用途或技术栈');
  assert.equal(app.document.querySelector('#search-input').getAttribute('aria-label'), '搜索项目或技能');
  assert.equal(app.document.querySelector('.tab[data-kind="project"]').getAttribute('aria-selected'), 'true');
  assert.equal(app.api.state.selectedId, 'local-my-app');
});

test('current GitHub search is presented as a current capability', () => {
  const html = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /aria-label="后续计划"/);
  assert.match(html, /aria-label="当前能力"/);
  assert.match(html, /GitHub 免登录搜索/);
});

test('necessary control borders meet 3:1 and search focus has a visible outline', () => {
  const css = fs.readFileSync(path.join(SITE, 'styles.css'), 'utf8');
  const value = (name) => css.match(new RegExp(name + ':\\s*(#[0-9a-f]{6})', 'i'))?.[1];
  const luminance = (hex) => {
    const channels = hex.slice(1).match(/../g).map((channel) => parseInt(channel, 16) / 255)
      .map((channel) => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
    return .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
  };
  const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05);
  const border = value('--control-border');
  assert.ok(border, 'define a dedicated accessible control border color');
  for (const surface of ['--site-surface', '--panel-strong', '--site-bg']) {
    assert.ok(contrast(border, value(surface)) >= 3, `${border} must contrast with ${surface}`);
  }
  assert.match(css, /\.search-box input:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--site-accent\)/);
  assert.match(css, /\.search-box\s*\{[^}]*border:\s*1px solid var\(--control-border\)/);
  assert.match(css, /\.button-ghost\s*\{[^}]*border-color:\s*var\(--control-border\)/);
  assert.match(css, /\.github-pager button\s*\{[^}]*border:\s*1px solid var\(--control-border\)/);
  assert.match(css, /\.round-button\s*\{[^}]*border:\s*1px solid var\(--control-border\)/);
  assert.match(css, /\.orbit-node\s*\{[^}]*border:\s*1px solid var\(--control-border\)/);
});
