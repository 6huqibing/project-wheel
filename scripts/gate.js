'use strict';
/**
 * 机械门禁（只扫磁盘资产，不扫对话文本）。
 * B 裁决生效：#fff/#000 例外已删除，组件样式命中即 P0，不存在恢复分支。
 * 运行：node scripts/gate.js
 */
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');

const UI_FILES = [
  'main.js', 'preload.js', 'app/index.html', 'app/styles.css', 'app/tokens.css',
  'app/app.js', 'app/bridge.js', 'app/wheel.js', 'app/graph.js', 'app/icons.js',
  'lib/scanner.js', 'lib/discover.js', 'lib/store.js', 'lib/payload.js', 'lib/icon.js',
  'lib/github.js', 'lib/ipc-policy.js', 'lib/temp-payloads.js', 'lib/project-bundle.js',
  'lib/skill-library.js'
];
const ALL_FILES = UI_FILES.concat([
  'scripts/gen-icons.js', 'scripts/check-syntax.js', 'scripts/selftest.js', 'scripts/gate.js',
  'scripts/probe-discovery.js', 'scripts/build-single-file.js', 'scripts/build-package.js',
  'scripts/verify-package.js', 'scripts/build-portable.js', 'scripts/generate-icon.js',
  'scripts/test-github.js', 'scripts/test-ipc-policy.js', 'scripts/test-scanner-security.js',
  'scripts/test-temp-payloads.js', 'scripts/test-project-bundle.js', 'scripts/test-skill-library.js',
  'site/app.test.js', 'site/github-search.test.js',
  'site/wheel-window.test.js', 'site/pwa.test.js', 'site/sw.js'
]);
const checks = [];
function ck(name, ok, detail) { checks.push({ name, ok: !!ok, detail: String(detail || '') }); }
function read(f) { try { return fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch { return ''; } }
const uiRaw = UI_FILES.map(read).join('\n');
const all = ALL_FILES.map(read).join('\n');
// 注释里的占位写法 var(--x) 不是真实引用，提取前剥离注释；emoji 扫描仍用原文
const ui = uiRaw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const stylesRaw = read('app/styles.css');
const styles = stylesRaw.replace(/\/\*[\s\S]*?\*\//g, '');

// P0-1 零 emoji 功能图标（不扫对话文本）
const EMOJI = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{1FA00}-\u{1FAFF}]/u;
const emojiHits = (uiRaw.match(new RegExp(EMOJI, 'gu')) || []);
ck('P0-1 零 emoji 功能图标', emojiHits.length === 0, emojiHits.slice(0, 5).join(' '));

// P0-2 零紫粉渐变
ck('P0-2 零紫粉渐变主视觉', !/linear-gradient/i.test(ui));

// P0-3 零空洞占位文案
ck('P0-3 零模板占位文案', !/lorem ipsum|welcome to our|sign up today/i.test(ui));

// Lucide 残留：只认专属图标名/肯定性来源断言，描述性否定句不误报
const LUCIDE = /(lucide-react|lucide-static|lucide\.dev|@lucide|lucide icons?|from ['"]lucide|ri-[a-z-]*lucide)/i;
ck('零 Lucide 残留（单一图标来源）', !LUCIDE.test(ui));

// H：组件样式零色值字面量（tokens.css 为唯一变量定义处，豁免）
const COLOR_LITERAL = /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|rgba?\(|hsla?\(|color-mix\(/gi;
const colorHits = styles.match(COLOR_LITERAL) || [];
ck('H 组件样式零色值字面量', colorHits.length === 0, colorHits.slice(0, 6).join(','));
const whiteBlack = styles.match(/#(?:fff|FFF|000|ffffff|FFFFFF|000000)\b/g) || [];
ck('B 裁决：#fff/#000 零命中（例外已删除）', whiteBlack.length === 0, whiteBlack.join(','));

// var() 漂移：引用未在 tokens.css 定义的 token 即 P0
const tokens = read('app/tokens.css');
const defined = new Set([...tokens.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
const used = new Set([...ui.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]));
const drift = [...used].filter((k) => !defined.has(k));
ck('var() 零漂移', drift.length === 0, drift.join(','));

// 双主题 key 差集为空 + 21 token 白名单
function keys(block) { return new Set([...block.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1])); }
const lightBlock = tokens.match(/:root\s*\{([\s\S]*?)\}/);
const darkBlock = tokens.match(/:root\[data-theme="deep-blue"\]\s*\{([\s\S]*?)\}/);
const lk = keys(lightBlock ? lightBlock[1] : '');
const dk = keys(darkBlock ? darkBlock[1] : '');
const missing = [...lk].filter((k) => !dk.has(k));
const extra = [...dk].filter((k) => !lk.has(k));
ck('双主题 token key 差集为空', missing.length === 0 && extra.length === 0,
  'missing=' + missing.join(',') + ' extra=' + extra.join(','));
ck('21 个 token 白名单', lk.size === 21, 'count=' + lk.size);

// 图标：14 个契约核心槽位全包含，超出项按 N 核来源
const icons = read('app/icons.js');
const CORE = ['ic-settings', 'ic-theme-light', 'ic-theme-dark', 'ic-search', 'ic-expand',
  'ic-collapse', 'ic-wheel', 'ic-reindex', 'ic-project', 'ic-skill', 'ic-cluster',
  'ic-drag-handle', 'ic-graph', 'ic-submit'];
ck('A32 14 个契约槽位全包含', CORE.every((k) => icons.includes('"' + k + '"')),
  CORE.filter((k) => !icons.includes('"' + k + '"')).join(','));
const sources = (icons.match(/"source":\s*"([^"]+)"/g) || []).map((s) => s.split('"')[3]);
ck('图标全部来自官方 *-line.svg', sources.length > 0 && sources.every((s) => s.endsWith('-line.svg')),
  'n=' + sources.length);
ck('图标许可按本机 License 原文', icons.includes('Remix Icon License v1.0') && !icons.includes('Apache-2.0'));

// 运行时零图标依赖
const pkg = JSON.parse(read('package.json') || '{}');
ck('生产依赖仅非图标 ZIP 库 fflate', (() => {
  const names = Object.keys(pkg.dependencies || {});
  return names.length === 1 && names[0] === 'fflate';
})(), JSON.stringify(pkg.dependencies || {}));
ck('devDependencies 显式白名单 remixicon', !!(pkg.devDependencies && pkg.devDependencies.remixicon));

// 契约安全
ck('autoPaste 无程序化置 true 路径', !/autoPaste\s*[:=]\s*true/.test(all));
ck('默认 fmt 显式声明为 brief', /DEFAULT_FMT\s*=\s*'brief'/.test(read('main.js')));
ck('fmt 枚举闭集', /brief.*standard.*full/.test(read('preload.js')));
ck('Canvas 边置信度零透明度表达', !/globalAlpha\s*=/.test(read('app/graph.js')));
ck('载荷不重新遍历用户目录', !/listDir\(/.test(read('lib/payload.js')));
ck('单一白名单导出', /TEXT_WHITELIST/.test(read('lib/scanner.js')));
ck('自动发现范围有限且有上限',
  /不递归全盘/.test(read('lib/discover.js')) &&
  /MAX_FOUND/.test(read('lib/discover.js')) && /CANDIDATE_PARENTS/.test(read('lib/discover.js')));
ck('用途字段与自动发现通道落地',
  /description/.test(read('lib/scanner.js')) &&
  /index:autodiscover/.test(read('main.js')) && /index:autodiscover/.test(read('preload.js')));
ck('悬浮提示延时与滚轮节流',
  /wheel-tooltip/.test(read('app/index.html')) &&
  /450/.test(read('app/app.js')) && /lastWheelAt/.test(read('app/app.js')));
ck('右侧抽屉与悬浮标识落地',
  /edge-handle/.test(read('app/index.html')) &&
  /btn-quit-edge/.test(read('app/index.html')) &&
  /window:set-drawer/.test(read('main.js')) && /window:set-drawer/.test(read('preload.js')));
ck('图标挂载不覆盖按钮文字',
  /insertAdjacentHTML/.test(read('app/icons.js')) &&
  !/el\.innerHTML\s*=/.test(read('app/icons.js')));
ck('图标 path 内联不依赖 use 引用',
  !/<use href="#pw-/.test(read('app/icons.js')));
ck('双击放大与缩小贴边落地',
  /btn-edge-expand/.test(read('app/index.html')) &&
  /aria-label="收起贴边"/.test(read('app/index.html')) && /aria-label="放大整个界面"/.test(read('app/index.html')) &&
  /expandFull/.test(read('app/app.js')) && /collapseToEdge/.test(read('app/app.js')));
ck('悬浮标识贴右缘全高竖向条且不铺满视口',
  /\.edge-handle\s*\{[^}]*right:\s*0/.test(read('app/styles.css')) &&
  !/\.edge-handle\s*\{[^}]*inset:\s*0/.test(read('app/styles.css')) &&
  /top:\s*0;\s*bottom:\s*0/.test(read('app/styles.css')));

ck('默认停靠右侧全高竖向面板（非顶部横条）',
  /schemaVersion:\s*2/.test(read('main.js')) &&
  /dock:\s*'right'/.test(read('main.js')) &&
  /drawer:\s*'expanded'/.test(read('main.js')));

ck('右侧展开/收起均为屏幕全高（非居中胶囊）',
  /dock === 'right'[\s\S]{0,260}wa\.height/.test(read('main.js')) &&
  !/right:0; top:50%/.test(read('app/styles.css')));
ck('全屏统一卡片网格且隐藏轮盘与箭头',
  /id="library-grid"/.test(read('app/index.html')) &&
  /body\[data-mode="full"\][^{]*#wheel/.test(read('app/styles.css')) &&
  /body\[data-mode="full"\][^{]*\.stage-arrow/.test(read('app/styles.css')));
ck('本地项目与 GitHub 技能操作通道齐备',
  ['app:pick-dir', 'skill:add-github', 'skill:remove', 'skill:list']
    .every((channel) => read('main.js').includes(channel) && read('preload.js').includes(channel)) &&
  /btn-add-local/.test(read('app/index.html')) && /github-skill-toggle/.test(read('app/index.html')));
ck('三项新能力纳入渲染自检',
  ['fullLibraryReady', 'addLocalReady', 'githubSkillReady']
    .every((name) => read('app/app.js').includes(name)));

const ok = checks.every((c) => c.ok);
console.log('GATE_JSON=' + JSON.stringify({
  ok, total: checks.length, passed: checks.filter((c) => c.ok).length,
  failed: checks.filter((c) => !c.ok), checks
}));
process.exitCode = ok ? 0 : 1;
