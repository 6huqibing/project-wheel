# Spec — 本地项目轮盘 MVP v0.1.0

> 状态：已实现并本机验证（静态 / 逻辑 / 渲染层启动）；跨应用拖拽的目标客户端接收行为未实测。
> 依据：用户口述需求 + 已确认的 10 项决策 + MVP 开发专家团封箱规格。

## 1. 产品定义

- 一句话：把本机散落的 GitHub 项目与 skill 技能包，变成可旋转的悬浮轮盘与可放大的关系全图，并把项目卡片送进 AI 对话窗口。
- 目标用户：本机同时维护多个项目、频繁借鉴/复用的一人开发者。
- 核心问题：找不到位置 / 不确定能不能用 / 带不进 AI 对话。

## 2. MVP 范围（锁定）

| 优先级 | 功能 | 验收摘要 |
|---|---|---|
| P0 | 纯本地只读扫描 | 0 次写 / 0 次执行；排除目录生效；幂等 |
| P0 | 项目与 skill 识别、引用连线与反查 | 合成 fixture 验证通过 |
| P0 | mini 齿轮轮盘 + 顶部/右侧停靠 + 双主题 | 前端自检 8/8 通过 |
| P0 | 三档载荷 + 截断标注 + token 粗估 | 31 项逻辑自检通过 |
| P0 | 系统级拖拽 + 剪贴板兜底 | 拖拽启动路径已实现；目标客户端接收未实测 |
| P0 | 放大全图 + mini↔full 共享 selectedId | Canvas 单元素渲染，DOM 挂载数恒 1 |
| P1 | 本地提问搜索 / 反查 | 中文 2-gram + 多字段加权，零网络零模型 |
| P1 | 静态可用性标签 | 只做推断，不执行代码，不进载荷 |
| P0 | 有限范围自动发现 | 首次启动自动加入项目；只读、不递归全盘、上限 60，结果可在设置里删改 |
| P0 | 项目用途提取与延时悬浮提示 | 静态提取 description，停留 450ms 显示；卡片区常驻显示 |
| P0 | 滚轮翻转齿轮 | 90ms 节流，向下/向上各翻一格 |

## 3. 明确不做

| 不做 | 原因 |
|---|---|
| 联网 GitHub 搜索 / 一键 clone | 可插拔第二数据源，默认关闭（用户来源口径待确认） |
| RAG / 向量检索 / 外部 LLM | 违背最少外部配置；检索定位为筛选器 |
| 自动模拟粘贴（Ctrl+V 注入） | 焦点控制与按键注入风险，默认关闭且无开启路径 |
| 执行项目代码做「能否跑」体检 | 只读契约与隐私红线 |
| 文件监听自动增量更新 | MVP 用手动重建索引 |
| 便携 exe / NSIS 安装包 | 本轮用 `start.bat` 交付可运行形态 |
| 全盘递归扫描 | 自动发现严格限定「主目录顶层 + 常见项目父目录一级子目录」，只读、不跟随符号链接、上限 60；结果写入设置可删 |
| 由程序执行项目代码来判断「能不能跑」 | 只读红线；用途与健康标签均为静态推断 |

## 4. 技术架构（版本锚定）

| 层 | 选型 | 版本 | 理由 |
|---|---|---|---|
| 桌面壳 | Electron | 45.3.2（内置 Node 24.22.2） | `webContents.startDrag` 提供 Windows `CF_HDROP` |
| 渲染层 | 原生 HTML/CSS/JS（无构建） | — | 下载即用、零前端工具链 |
| 图标 | Remix Icon 官方 `*-line.svg` 静态内联 | remixicon 4.9.1（devDependency） | 单一来源、零运行时依赖 |
| 索引 | `index.json` + 内存加权检索 | — | 实际生效 `json-memory` |
| 打包 | 未启用；`start.bat` 直接调用 electron.exe | — | 最快可运行 |

engine 闭集（Spec 独立常量）：`sqlite-fts5 | sqljs | json-memory`。启动一次性 resolve，运行期恒定；`index:read` 的 `engine` 回传**生效值**，`sqliteProbe` 单独字段报告探测值，不谎报启用。

## 5. IPC 通道清单

详见 `docs/API.md`。preload 使用通道白名单 + 枚举校验，非法 `fmt` / `mode` / `dock` 大声失败，不静默兜底。

## 6. 数据模型

`Project`（含 `description` 用途 / `fileManifest` / `manifestSig` / 静态健康标签）、`Skill`、`Edge`（kind + confidence + evidence）、`Card`、`PayloadTemplate`、`ScanRoot`、`AppConfig`。扫描与载荷共用单一 `TEXT_WHITELIST`。

## 7. 页面与状态

单窗口两态：`mini`（轮盘 + 卡片 + 搜索 + 状态栏）/ `full`（Canvas 全图）。`body[data-mode]`、`body[data-dock]`、`documentElement[data-theme]` 驱动。全局 `selectedId` 为唯一状态源，mini 角度纯派生。

## 8. 设计 Token

`app/tokens.css` 定义 21 个语义 token，light / deep-blue 两侧 key 差集为空，组件样式零色值字面量，正文对比度按 ≥4.5:1，热区 ≥44×44，焦点环 2px `var(--ring)`。图标 14 个契约核心槽位 + 7 个具名辅助槽位，尺寸仅 16/20/24。

## 9. 验收标准

见 `docs/QA-REPORT.md` 与 `scripts/selftest.js`（31 项）、`scripts/gate.js`（20 项）、`scripts/check-syntax.js`（15 文件）。

## 10. 边界与约束

- 只读：仅 `readdir/stat/openSync('r')/readSync`；不跟随符号链接；排除 `node_modules/.git/dist/venv` 等。
- 写操作仅限 `%APPDATA%/project-wheel` 与系统临时目录。
- 载荷含本机绝对路径，首次拖拽显式提示。
- 多显示器 / 不同 DPI：仅按主显示器计算，未实测。

## 11. 已知坑与偏差

| 坑/偏差 | 处理 |
|---|---|
| 沙箱注入 `ELECTRON_RUN_AS_NODE=1` | `start.bat` 显式清空；否则 Electron 变纯 Node 导致 `ipcMain` undefined |
| 受限环境 GPU 进程崩溃 | 产品默认 `disableHardwareAcceleration()`；另提供 `start-safe.bat` |
| Remix Icon 官方 line 为 fill 式轮廓 | 按官方 path 与渲染属性原样复制，不叠加 stroke（A32 pass with conditions） |
| ADR-003 原文写 MiniSearch | 未引入该依赖，实为内存加权检索，记为 MVP 落地偏差 |
| `node:sqlite` 探测可用 | 实验特性，未启用 FTS5，如实显示 `json-memory` |

## 12. 端到端验证

```bash
node scripts/check-syntax.js
node scripts/selftest.js
node scripts/gate.js
node_modules/electron/dist/electron.exe . --selftest --disable-gpu --disable-gpu-compositing --disable-software-rasterizer --no-sandbox
```

启动冒烟输出 `SELFTEST_JSON` 含 `rendererErrors: []` 与 `rendererSelfTest.ok: true` 即渲染层加载成功。
