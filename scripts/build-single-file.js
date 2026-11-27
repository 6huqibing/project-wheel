'use strict';
/** 把 app/ 下所有 CSS/JS 内联进 index.html，生成零依赖单文件 HTML。 */
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'app');
const OUT = path.join(ROOT, '项目轮盘-单文件版.html');

const CSS_FILES = ['tokens.css', 'styles.css'];
const JS_FILES = ['icons.js', 'bridge.js', 'wheel.js', 'graph.js', 'app.js'];

let html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
const css = CSS_FILES.map((f) => '/* ' + f + ' */\n' + fs.readFileSync(path.join(APP, f), 'utf8')).join('\n');
const js = JS_FILES.map((f) => '/* ' + f + ' */\n' +
  fs.readFileSync(path.join(APP, f), 'utf8').replace(/<\/script/gi, '<\\/script')).join('\n;\n');

html = html
  .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i,
    '<!-- 单文件版：样式与脚本已内联，CSP 元标签移除以便 file:// 直接打开 -->')
  .replace(/<link rel="stylesheet" href="[^"]+\.css">\s*/gi, '')
  .replace(/<script src="[^"]+"><\/script>\s*/gi, '')
  .replace('</head>', '<style>\n' + css + '\n</style>\n</head>')
  .replace('</body>', '<script>\n' + js + '\n</script>\n</body>');

fs.writeFileSync(OUT, html, 'utf8');
const externalRefs = html.match(/(?:src|href)="[^"]+\.(?:js|css)"/gi) || [];
console.log('SINGLE_FILE_JSON=' + JSON.stringify({
  out: path.basename(OUT),
  bytes: Buffer.byteLength(html, 'utf8'),
  cssBytes: Buffer.byteLength(css, 'utf8'),
  jsBytes: Buffer.byteLength(js, 'utf8'),
  inlineStyleBlocks: (html.match(/<style>/g) || []).length,
  inlineScriptBlocks: (html.match(/<script>/g) || []).length,
  externalRefs: externalRefs.length,
  hasTooltip: html.includes('wheel-tooltip'),
  hasAutodiscoverButton: html.includes('btn-autodiscover'),
  ok: externalRefs.length === 0 && html.includes('<style>') && html.includes('<script>')
}));
