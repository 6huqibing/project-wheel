'use strict';
/** 全量 JS 语法检查（vm.Script 只解析不执行）。运行：node scripts/check-syntax.js */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.join(__dirname, '..');
const FILES = [
  'main.js', 'preload.js',
  'lib/scanner.js', 'lib/discover.js', 'lib/store.js', 'lib/payload.js', 'lib/icon.js',
  'lib/github.js', 'lib/ipc-policy.js', 'lib/temp-payloads.js', 'lib/project-bundle.js',
  'lib/skill-library.js',
  'app/app.js', 'app/bridge.js', 'app/wheel.js', 'app/graph.js', 'app/icons.js',
  'site/app.js', 'site/github-search.js', 'site/wheel-window.js', 'site/sw.js',
  'site/app.test.js', 'site/github-search.test.js', 'site/wheel-window.test.js', 'site/pwa.test.js',
  'scripts/gen-icons.js', 'scripts/generate-icon.js', 'scripts/check-syntax.js', 'scripts/selftest.js',
  'scripts/test-github.js', 'scripts/test-ipc-policy.js', 'scripts/test-scanner-security.js',
  'scripts/test-temp-payloads.js', 'scripts/test-project-bundle.js', 'scripts/test-skill-library.js',
  'scripts/gate.js', 'scripts/probe-discovery.js', 'scripts/build-single-file.js',
  'scripts/build-package.js', 'scripts/verify-package.js', 'scripts/build-portable.js'
];
const failed = [];
for (const f of FILES) {
  try { new vm.Script(fs.readFileSync(path.join(ROOT, f), 'utf8'), { filename: f }); }
  catch (e) { failed.push({ file: f, error: e.message }); }
}
console.log('SYNTAX_JSON=' + JSON.stringify({
  ok: failed.length === 0, total: FILES.length, passed: FILES.length - failed.length, failed
}));
process.exitCode = failed.length ? 1 : 0;
