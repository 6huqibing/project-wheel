'use strict';
/**
 * 从本地官方 Remix Icon SVG 源文件生成 app/icons.js。
 * 规则：只取 *-line.svg；path 的 d 原样复制；未命中按候选词根裁次选；绝不手写 d、绝不换库。
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const ICON_DIR = path.join(ROOT, 'node_modules', 'remixicon', 'icons');
const OUT = path.join(ROOT, 'app', 'icons.js');

// slot = 设计契约槽位 ID（14 个核心 + 8 个 UI 必需辅助）；alias = Remix 语义别名
const SLOTS = [
  { slot: 'ic-settings', alias: 'ri-settings-3-line', roots: ['settings-3', 'settings-5', 'settings'] },
  { slot: 'ic-theme-light', alias: 'ri-sun-line', roots: ['sun', 'sun-foggy'] },
  { slot: 'ic-theme-dark', alias: 'ri-moon-line', roots: ['moon', 'moon-clear'] },
  { slot: 'ic-search', alias: 'ri-search-line', roots: ['search', 'search-2', 'search-eye'] },
  { slot: 'ic-expand', alias: 'ri-maximize-line', roots: ['fullscreen', 'zoom-in', 'arrow-up-right'] },
  { slot: 'ic-collapse', alias: 'ri-minimize-line', roots: ['fullscreen-exit', 'zoom-out', 'arrow-down-left'] },
  { slot: 'ic-wheel', alias: 'ri-arrow-right-line', roots: ['arrow-right', 'arrow-right-s'] },
  { slot: 'ic-reindex', alias: 'ri-refresh-line', roots: ['refresh', 'restart'] },
  { slot: 'ic-project', alias: 'ri-code-box-line', roots: ['code-box', 'code-s-slash'] },
  { slot: 'ic-skill', alias: 'ri-links-line', roots: ['links', 'link'] },
  { slot: 'ic-cluster', alias: 'ri-layout-grid-line', roots: ['layout-grid', 'grid', 'function'] },
  { slot: 'ic-drag-handle', alias: 'ri-drag-move-line', roots: ['drag-move', 'drag-move-2', 'draggable'] },
  { slot: 'ic-graph', alias: 'ri-database-2-line', roots: ['database-2', 'database'] },
  { slot: 'ic-submit', alias: 'ri-file-copy-line', roots: ['file-copy', 'file-copy-2', 'clipboard'] },
  { slot: 'aux-prev', alias: 'ri-arrow-left-line', roots: ['arrow-left', 'arrow-left-s'] },
  { slot: 'aux-folder', alias: 'ri-folder-open-line', roots: ['folder-open', 'folder-2', 'folder'] },
  { slot: 'aux-zoom-in', alias: 'ri-add-line', roots: ['add', 'add-circle'] },
  { slot: 'aux-zoom-out', alias: 'ri-subtract-line', roots: ['subtract', 'checkbox-indeterminate'] },
  { slot: 'aux-close', alias: 'ri-close-line', roots: ['close', 'close-circle'] },
  { slot: 'aux-delete', alias: 'ri-delete-bin-line', roots: ['delete-bin', 'delete-bin-2'] },
  { slot: 'aux-info', alias: 'ri-information-line', roots: ['information', 'question'] }
];

function collectLineIcons(dir, map) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectLineIcons(full, map);
    else if (entry.name.endsWith('-line.svg')) map.set(entry.name.slice(0, -4), full);
  }
}

function extractPaths(file) {
  const svg = fs.readFileSync(file, 'utf8');
  const out = [];
  for (const m of svg.matchAll(/<path\b([^>]*)>/g)) {
    const d = m[1].match(/d="([^"]+)"/);
    if (!d) continue;
    const clip = m[1].match(/clip-rule="([^"]+)"/);
    const fillRule = m[1].match(/fill-rule="([^"]+)"/);
    const extra = clip ? ` clip-rule="${clip[1]}"` : fillRule ? ` fill-rule="${fillRule[1]}"` : '';
    out.push(`<path d="${d[1]}"${extra}/>`);
  }
  if (!svg.includes('<path')) {
    for (const m of svg.matchAll(/<(circle|rect|polygon)\b([^>]*)>/g)) out.push(`<${m[1]}${m[2]}/>`);
  }
  return out.join('');
}

function main() {
  const available = new Map();
  collectLineIcons(ICON_DIR, available);
  const symbols = {};
  const resolved = [];
  const missed = [];
  const aliases = {};
  for (const slot of SLOTS) {
    const hit = slot.roots.find((r) => available.has(r + '-line'));
    if (!hit) { missed.push(slot.slot); continue; }
    symbols[slot.slot] = extractPaths(available.get(hit + '-line'));
    aliases[slot.alias] = slot.slot;
    resolved.push({ slot: slot.slot, alias: slot.alias, source: hit + '-line.svg' });
  }
  const header = `/* 来源：Remix Icon（Remix Icon License v1.0, January 2026，许可原文见 node_modules/remixicon/License），
   本地 node_modules/remixicon/icons/*-line.svg。
   path 原样复制自官方 24 网格 line 源；仅 *-line，拒 *-fill。
   本文件为全项目唯一图标资产表；零运行时图标依赖、零 emoji、零第二套库。 */`;
  const body = `(function (global) {
  'use strict';
  const SYMBOLS = ${JSON.stringify(symbols, null, 2)};
  const ALIASES = ${JSON.stringify(aliases, null, 2)};
  const RESOLVED = ${JSON.stringify(resolved, null, 2)};
  const PW = global.PW = global.PW || {};
  let mounted = false;
  function resolve(name) { return SYMBOLS[name] ? name : (ALIASES[name] || null); }
  PW.iconSources = RESOLVED;
  PW.iconSlots = Object.keys(SYMBOLS);
  PW.mountIcons = function (root) {
    const scope = root || document;
    if (!mounted) {
      const defs = Object.keys(SYMBOLS).map(function (k) {
        return '<symbol id="pw-' + k + '" viewBox="0 0 24 24">' + SYMBOLS[k] + '</symbol>';
      }).join('');
      const sprite = document.createElement('svg');
      sprite.setAttribute('class', 'pw-sprite');
      sprite.setAttribute('aria-hidden', 'true');
      sprite.setAttribute('focusable', 'false');
      sprite.innerHTML = '<defs>' + defs + '</defs>';
      document.body.appendChild(sprite);
      mounted = true;
    }
    scope.querySelectorAll('[data-icon]').forEach(function (el) {
      const name = el.getAttribute('data-icon');
      const size = [16, 20, 24].includes(Number(el.getAttribute('data-size')))
        ? Number(el.getAttribute('data-size')) : 20;
      const key = resolve(name);
      if (!key) return;
      // 只替换图标本身，绝不覆盖整个 innerHTML（否则会吃掉按钮里的文字子节点）
      // path 直接内联，不依赖 <use> 引用（file:// 与部分渲染环境下 use 会空白）
      const oldIcon = el.querySelector('.pw-icon');
      if (oldIcon) oldIcon.remove();
      el.insertAdjacentHTML('afterbegin', '<svg class="pw-icon" width="' + size + '" height="' + size +
        '" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">' +
        SYMBOLS[key] + '</svg>');
    });
  };
  PW.icon = function (name, size) {
    const s = [16, 20, 24].includes(size) ? size : 20;
    const key = resolve(name) || 'aux-info';
    return '<svg class="pw-icon" width="' + s + '" height="' + s +
      '" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">' +
      SYMBOLS[key] + '</svg>';
  };
})(window);
`;
  fs.writeFileSync(OUT, header + '\n' + body, 'utf8');
  console.log('GEN_ICONS_JSON=' + JSON.stringify({
    resolved: resolved.length, missed, out: path.relative(ROOT, OUT)
  }));
  if (missed.length) process.exitCode = 1;
}

main();
