'use strict';
/**
 * 逻辑自检：合成 fixture 落在 os.tmpdir()，零用户真实私有路径、零外部依赖。
 * 运行：node scripts/selftest.js
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const ROOT = path.join(__dirname, '..');
const scanner = require(path.join(ROOT, 'lib', 'scanner'));
const discover = require(path.join(ROOT, 'lib', 'discover'));
const store = require(path.join(ROOT, 'lib', 'store'));
const payload = require(path.join(ROOT, 'lib', 'payload'));

const FIXTURE = path.join(os.tmpdir(), 'pw-selftest-' + crypto.randomBytes(4).toString('hex'));
const results = [];
function check(name, cond, detail) { results.push({ name, pass: !!cond, detail: String(detail || '') }); }

function buildFixture() {
  const a = path.join(FIXTURE, 'fixture-vite');
  const b = path.join(FIXTURE, 'fixture-python');
  fs.mkdirSync(path.join(a, 'src'), { recursive: true });
  fs.mkdirSync(path.join(a, 'skills', 'ui-review'), { recursive: true });
  fs.mkdirSync(b, { recursive: true });
  fs.writeFileSync(path.join(a, 'package.json'),
    JSON.stringify({ name: 'fixture-vite', description: '合成测试用前端应用，验证用途提取',
      scripts: { dev: 'vite' } }));
  fs.writeFileSync(path.join(a, 'README.md'), '# fixture\n\n演示项目，使用 ui-review skill。\n');
  fs.writeFileSync(path.join(a, 'src', 'main.js'), 'console.log("fixture");\n');
  fs.writeFileSync(path.join(a, 'skills', 'ui-review', 'SKILL.md'),
    '---\nname: ui-review\ndescription: 界面评审技能\n---\n\n# ui-review\n');
  fs.writeFileSync(path.join(a, 'LARGE.md'), 'x'.repeat(30000));
  fs.writeFileSync(path.join(b, 'pyproject.toml'), '[project]\nname="fixture-python"\n');
  fs.writeFileSync(path.join(b, 'main.py'), 'print("fixture")\n');
  fs.writeFileSync(path.join(b, 'AGENTS.md'), '# agents for fixture-python\n');
  return [a, b];
}

try {
  buildFixture();
  const FIXTURE_A = path.join(FIXTURE, 'fixture-vite');
  const idx = scanner.scanRoots([FIXTURE], { maxDepth: 3 });
  const a = idx.projects.find((p) => p.name === 'fixture-vite');

  check('扫描识别到项目', idx.projects.length >= 2, 'projects=' + idx.projects.length);
  check('识别到 skill', idx.skills.length >= 2, 'skills=' + idx.skills.length);
  check('项目与 skill 建立引用边', idx.edges.length >= 2, 'edges=' + idx.edges.length);
  check('只读契约：0 次写 / 0 次执行',
    idx.stats.writeOps === 0 && idx.stats.execOps === 0, JSON.stringify(idx.stats));
  check('runHint 规则 dev→npm run dev', a && a.runHint === 'npm run dev', a && a.runHint);
  check('静态体检保守判定为 unknown', a && a.health === 'unknown', a && a.health);
  check('fileManifest 包含源码文件',
    a && a.fileManifest.some((f) => f.rel.endsWith('main.js')),
    a && a.fileManifest.map((f) => f.rel).join(','));
  check('manifestSig 稳定可复现', a && /^[0-9a-f]{16}$/.test(a.manifestSig || ''), a && a.manifestSig);
  check('扫描与载荷共用单一白名单',
    !!scanner.TEXT_WHITELIST && scanner.TEXT_EXT === scanner.TEXT_WHITELIST);

  const brief = payload.renderPayload(a, 1, payload.collectFiles(a, 1));
  check('brief 载荷含绝对路径', brief.text.includes(a.absPath));
  check('三档载荷均不含体检结论',
    !/静态标签|health|runHint|hasReadme/.test(brief.text));
  const standard = payload.renderPayload(a, 2, payload.collectFiles(a, 2));
  check('standard 载荷含关键文件正文', standard.text.includes('console.log'));
  const full = payload.renderPayload(a, 3, payload.collectFiles(a, 3));
  check('截断显式标注原因 + 已写入字符数',
    full.truncated && /原因=/.test(full.text) && /已写入/.test(full.text) && !!full.truncatedReason,
    full.truncatedReason);
  check('full 载荷不含体检结论', !/静态标签|health|runHint/.test(full.text));
  check('载荷 token 预估为估算标注', /粗估/.test(full.text));
  check('项目用途从 package.json 提取',
    a && a.description === '合成测试用前端应用，验证用途提取', a && a.description);
  check('brief 载荷包含用途行', brief.text.includes('用途：'));
  check('无描述时给出静态推断兜底',
    (() => { const p = idx.projects.find((x) => x.name === 'fixture-python');
      return !!p && /由技术特征推断/.test(p.description); })(), '');

  check('validateManifest 未过期时通过', payload.validateManifest(a).stale === false);
  fs.appendFileSync(path.join(FIXTURE_A, 'src', 'main.js'), '\n// changed after scan\n');
  check('validateManifest 检出 INDEX_STALE', payload.validateManifest(a).stale === true);

  // 自动发现：用合成目录作为 home，绝不扫描用户真实主目录
  const found = discover.discoverRoots({ home: FIXTURE });
  check('自动发现识别到合成项目', found.roots.length >= 2,
    'roots=' + found.roots.length + ' stats=' + JSON.stringify(found.stats));
  check('自动发现严格只读（0 写 / 0 执行）',
    found.stats.writeOps === 0 && found.stats.execOps === 0);
  check('自动发现范围声明有限且非全盘',
    /不递归全盘/.test(found.scope) && found.stats.parentsChecked >= 0);
  check('自动发现带收录上限', discover.MAX_FOUND === 60 && found.roots.length <= discover.MAX_FOUND);
  check('非项目目录不被误收录',
    discover.looksLikeProject(path.join(FIXTURE, 'fixture-vite', 'src')) === null);

  check('检索命中项目（经 skill 名）', store.search(idx, 'ui-review').projects.length >= 1);
  const rev = store.search(idx, '哪个项目用了 ui-review');
  check('反查返回引用项目', !!(rev.reverse && rev.reverse.projects.length >= 1));
  check('中文 2-gram 检索召回', store.search(idx, '演示').projects.length >= 1);

  const eng = store.resolveEngine();
  check('engine 生效值在闭集内',
    ['sqlite-fts5', 'sqljs', 'json-memory'].includes(eng.engine), eng.engine);
  check('engine 降级链三值一致',
    eng.chain.join('|') === 'sqlite-fts5|sqljs|json-memory', eng.chain.join('|'));
  check('错误码四项齐备',
    ['INDEX_NOT_BUILT', 'INDEX_CORRUPT', 'INDEX_STALE', 'QUERY_UNSUPPORTED']
      .every((k) => store.ERRORS[k] === k));

  const icons = fs.readFileSync(path.join(ROOT, 'app', 'icons.js'), 'utf8');
  check('图标资产表含官方 path', icons.includes('<path d='));
  check('图标资产表零 Lucide 专属命名', !/lucide/i.test(icons));
  const CORE_SLOTS = ['ic-settings', 'ic-theme-light', 'ic-theme-dark', 'ic-search',
    'ic-expand', 'ic-collapse', 'ic-wheel', 'ic-reindex', 'ic-project', 'ic-skill',
    'ic-cluster', 'ic-drag-handle', 'ic-graph', 'ic-submit'];
  check('Spec 14 个核心槽位齐全',
    CORE_SLOTS.every((k) => icons.includes('"' + k + '"')),
    CORE_SLOTS.filter((k) => !icons.includes('"' + k + '"')).join(','));
  check('图标许可按本机 License 原文',
    icons.includes('Remix Icon License v1.0') && !icons.includes('Apache-2.0'));

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  check('运行时仅 ZIP 非图标依赖',
    Object.keys(pkg.dependencies || {}).length === 1 && typeof pkg.dependencies.fflate === 'string');
  check('remixicon 仅在 devDependencies', !!(pkg.devDependencies && pkg.devDependencies.remixicon));
  const jsText = ['main.js', 'preload.js', path.join('app', 'app.js'), path.join('app', 'bridge.js')]
    .map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
  check('autoPaste 无程序化置 true 路径', !/autoPaste\s*[:=]\s*true/.test(jsText));
  check('默认载荷档位显式声明为 brief',
    /DEFAULT_FMT\s*=\s*'brief'/.test(fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8')));
  const appSource = fs.readFileSync(path.join(ROOT, 'app', 'app.js'), 'utf8');
  check('fullLibraryReady 全屏卡片自检落地',
    /fullLibraryReady/.test(appSource) && /library-grid/.test(appSource));
  check('addLocalReady 本地添加自检落地',
    /addLocalReady/.test(appSource) && /btn-add-local/.test(appSource));
  check('githubSkillReady 技能管理自检落地',
    /githubSkillReady/.test(appSource) && /github-skill-toggle/.test(appSource));
} catch (e) {
  check('自检执行无异常', false, e.stack || e.message);
} finally {
  try { fs.rmSync(FIXTURE, { recursive: true, force: true }); } catch { /* ignore */ }
}

const ok = results.every((r) => r.pass);
console.log('SELFTEST_JSON=' + JSON.stringify({
  ok, total: results.length, passed: results.filter((r) => r.pass).length,
  failed: results.filter((r) => !r.pass), results
}));
process.exitCode = ok ? 0 : 1;
