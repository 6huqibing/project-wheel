# 接口契约 — 本地项目轮盘 MVP

> 所有跨进程调用经 `preload.js` 白名单；渲染层不接触 Node API，不拼接 FTS5 MATCH 语法。

## 1. IPC 通道

| 通道 | 方向 | 入参 | 出参 | 失败语义 |
|---|---|---|---|---|
| `config:get` | invoke | — | 配置 + `engine` + `fmtDefault` + `virtualizeThreshold` | — |
| `config:set` | invoke | patch 对象 | 新配置 | 非法 `fmt` 抛错，不静默兜底 |
| `app:paths` | invoke | — | dataDir / tempDir / userData | — |
| `app:versions` | invoke | — | electron / node 版本 | — |
| `app:quit` | invoke | — | true | — |
| `app:pick-dir` | invoke | — | `{ok, path}` 或 `{ok:false, canceled}` | 系统目录对话框 |
| `index:read` | invoke | — | `{ok, index, engine, config}` | 索引损坏返回 `ok:false` + `INDEX_CORRUPT` + 三要素说明，不自动换 engine |
| `index:scan` | invoke | `{roots[], maxDepth}` | `{ok, index, engine}` | 未配置根目录返回 `ok:false` + 原因 |
| `index:autodiscover` | invoke | `{home?}`（可注入合成目录） | `{ok, added, roots, index, discovery, engine}` | 冒烟测试跳过；浏览器降级模式返回 `ok:false` + 原因 |
| `index:search` | invoke | 查询字符串 | `{mode, projects, skills, reverse}` | — |
| `payload:render` | invoke | `{projectId, fmt}` | 载荷响应（见 §3） | 未找到项目抛错；内容过期抛 `INDEX_STALE` |
| `drag:start` | send | 临时 `.md` 路径 | 事件 `drag:started` / `drag:error` | 文件缺失显式报错，不静默成功 |
| `clipboard:write` | invoke | 文本 | true | 100% 可用兜底 |
| `temp:clean` | invoke | — | `{removed}` | — |
| `folder:open` | invoke | 绝对路径 | true | 浏览器降级模式抛 `QUERY_UNSUPPORTED` |
| `window:set-mode` | invoke | `'mini' \| 'full'` | `{mode, bounds}` | 非法值抛错 |
| `window:set-dock` | invoke | `'top' \| 'right'` | `{dock, bounds}` | 非法值抛错 |

事件（main → renderer）：`drag:started`（含「无法判定目标是否接收」说明）、`drag:error`（含 fallback 建议）。

## 2. 载荷档位（Spec 锁定）

`fmt` 枚举 `brief | standard | full`，默认 `brief` 在 `main.js: DEFAULT_FMT` 显式声明，preload 边界校验非法值大声失败。

| 档 | 字段 | 限额 |
|---|---|---|
| `brief` | name / absPath / techStack / entryFiles / topTree(≤12) / readmeSummary / markers | ≤6000 字符，默认 |
| `standard` | brief + README 全文 + 配置清单 + 入口文件正文 | ≤12 文件、单文件 6000 字符、总量 20000 |
| `full` | brief + `fileManifest` 白名单文本（深度 3） | ≤200 文件、单文件 20000、总量 200000 |

三档**均含** `- 用途：...` 行（来自 `Project.description`，静态提取），**均不含** `health / runHint / has*`；静态标签只在 UI 卡片区与悬浮提示中显示。截断必须在载荷文本内标注「原因 + 原始字符数 + 已写入字符数」，响应带 `truncated:boolean` 与 `truncatedReason`。token 预估按 4 字符/token 粗估并显式标注非精确。

## 3. `payload:render` 响应

```json
{
  "ok": true, "fmt": "brief", "tier": 1, "tmpPath": ".../card-<hash>.md",
  "expiresAt": 173..., "text": "# 项目卡片：...",
  "tokenEstimate": 120, "totalChars": 480,
  "truncated": false, "truncatedReason": "",
  "truncatedFiles": [], "omittedFiles": 0, "loadedFiles": []
}
```

幂等键 = `sha1(projectId | fmt | manifestSig)`，同一内容复用同一临时文件，不重复写盘。`manifestSig` 由扫描阶段 `fileManifest` 的 `rel + size + mtime` 汇总得到。

## 4. 错误码

| 码 | 含义 | 处理 |
|---|---|---|
| `INDEX_NOT_BUILT` | 索引尚未建立 | 提示重建索引 |
| `INDEX_CORRUPT` | `index.json` 本身损坏 | 大声失败（哪一级 / 期望什么 / 实际什么），不自动降级 |
| `INDEX_STALE` | 载荷内容与索引 size/mtime 不一致 | 提示「内容已过期，请重建索引」，不静默读取 |
| `QUERY_UNSUPPORTED` | 浏览器降级模式不支持该能力 | 显式提示切换桌面模式 |

## 5. engine 契约

闭集：`sqlite-fts5 | sqljs | json-memory`（Spec 独立常量，不从运行结果反推）。启动一次性 resolve，运行期恒定、禁止动态切换；跳级在启动日志显式留痕。

- `index:read` 的 `engine` = **实际生效级**（本 MVP 为 `json-memory`）。
- `sqliteProbe` = 探测值，单独字段，不谎报启用。
- 前两级未启用 / 未实测：`sql.js` 是否编译 FTS5 未验证，打包后 `node:sqlite` 导入路径未验证。

## 6. 只读与临时文件契约

- 扫描白名单：`lib/scanner.js: TEXT_WHITELIST` 为**唯一来源**，扫描建 `fileManifest` 与载荷取材共用，载荷阶段不重新遍历目录。
- 允许的系统调用：`readdirSync / statSync / openSync('r') / readSync / closeSync`。
- 写操作仅限 `%APPDATA%/project-wheel`（索引、配置）与 `%TEMP%/project-wheel-payloads`（拖拽 `.md`）。
- 临时载荷：TTL 5 分钟、退出全清、设置页手动全清；目录上限与杀软锁定行为**未实测**。

## 6.1 自动发现契约（`lib/discover.js`）

`discoverRoots({home})` 返回 `{roots, items, stats, home, scope}`。范围固定为：

1. 主目录顶层目录中本身就是项目的那些；
2. `CANDIDATE_PARENTS` 中存在的父目录的**一级子目录**（以及父目录本身）。

约束：`MAX_FOUND = 60`、`MAX_CHILDREN = 120`；只调用 `readdirSync(withFileTypes)` / `statSync`；`Dirent.isDirectory()` 对符号链接为 false，天然不跟随；跳过 `EXCLUDE` 与隐藏目录；`stats.writeOps / execOps` 恒为 0。判定复用 `scanner.markerScore`，特征打分 ≥3 才收录，每条带 `markers` 可追溯依据。

`index:autodiscover` 把结果与现有 `config.roots` 去重合并 → 写回配置 → 立即 `scanRoots` 重建索引 → 返回新索引。首次启动且索引为空时由渲染层自动触发（silent 模式，不弹提示）；冒烟测试主进程直接跳过，避免扫描真实主目录。浏览器降级模式明确返回 `ok:false` + 原因，不伪装成功。

## 6.2 用途字段与悬浮提示

`Project.description` 由 `scanner.extractDescription` 静态提取，优先级：`package.json description` → `pyproject.toml` / `Cargo.toml` 的 `description` → README 首段（跳过标题、列表、链接） → 「由技术特征推断：… 项目（未找到项目描述，建议补 README）」。全部只读，不执行代码。

渲染层：轮盘节点 `data-project-id` + 事件委托，`mouseover` 延时 450ms 显示 `#wheel-tooltip`；全图 Canvas 通过 `graph.init(canvasEl, onClick, onHover)` 的第三参数复用同一 tooltip；滚轮 `wheel` 事件 90ms 节流调用 `PW.wheel.rotate(±1)`。

## 7. ADR 摘要

| ADR | 决策 | 状态 |
|---|---|---|
| ADR-001 | 桌面壳选 Electron（非 Tauri），取 `startDrag` 的 `CF_HDROP` | Accepted |
| ADR-002 | 拖拽交临时 `.md` 文件句柄，而非拖纯文本 | Accepted；目标客户端接收未实测 |
| ADR-003 | 索引三级降级 `node:sqlite → sql.js → JSON` | Accepted；MVP 只启用第 3 级，未引入 MiniSearch，记为落地偏差 |
| ADR-004 | 图标锁定 Remix Icon 官方 `*-line.svg` 单一来源 | Accepted；许可 `Remix Icon License v1.0 (January 2026)` |
