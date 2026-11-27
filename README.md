# 项目轮盘 · Project Wheel

把本地项目、技能包和 GitHub 公开仓库放进同一个轮盘。选中本地项目后，可把项目卡片拖进 AI 对话，或用剪贴板粘贴；无需登录即可搜索 GitHub 仓库，发现值得借鉴的项目。

## 下载与运行

前往 [Releases](releases/latest) 下载 Windows 版本：

- **便携版**：下载后解压，双击 `项目轮盘-1.0.0-x64-portable.exe`，无需安装。
- **安装版**：双击 `项目轮盘-1.0.0-x64-setup.exe`，按向导安装。

首次启动会自动探测常见项目目录。扫描只读，不会修改或执行项目文件。软件不会上传本地项目内容。

## 功能

- **项目 / 技能 / GitHub 三档轮盘**：滚轮或左右按钮切换，底部显示一句话用途。
- **GitHub 免登录搜索**：按 Star 排序，支持分页、仓库详情和默认浏览器打开。
- **本地加权检索**：中文 2-gram + 英文词，支持“哪个项目用了某技能”的反查。
- **三档项目载荷**：摘要卡片、关键文件正文、全量源码快照；带 token 粗估和截断说明。
- **跨应用拖拽**：把本地项目卡片拖进 AI 客户端；目标不支持时用 `Ctrl+V` 粘贴。
- **有限范围自动发现**：只检查主目录顶层和常见项目父目录的一级子目录，最多收录 60 个目录。
- **安全边界**：IPC 仅接受应用主页面的请求；配置、拖拽路径和外部链接均有白名单校验。

## 隐私说明

本地扫描只读取用户添加的根目录，应用写入仅限：

- `%APPDATA%/project-wheel`：配置与索引；
- 系统临时目录：拖拽载荷，5 分钟过期，退出时清理。

GitHub 搜索只会把搜索关键词发送到 GitHub 公共 Repository Search API，不需要账号或令牌，也不会上传本地文件、索引或项目正文。

## 从源码运行

要求 Node.js 22+、npm 和 Windows 10/11。

```bash
npm ci
npm start
```

常用命令：

```bash
npm test          # 单元测试
npm run check     # 语法检查、逻辑自检、界面门禁
npm run smoke     # 真实 Electron 渲染层冒烟
npm run dist      # 构建便携版与 NSIS 安装版，输出到 release/
```

## 项目结构

```text
main.js                 Electron 主进程与 IPC
preload.js              渲染层白名单桥接
app/                    轮盘、搜索、设置等界面
lib/scanner.js          只读扫描与项目/技能识别
lib/discover.js         有限范围自动发现
lib/store.js            索引持久化与本地检索
lib/payload.js          三档载荷与过期校验
lib/github.js           GitHub 公共搜索
lib/ipc-policy.js       IPC、配置、路径与链接安全策略
site/                   已发布的静态网站源码
scripts/                测试、自检、图标生成与构建脚本
build/icon.png          原创应用图标
```

## 已知边界

- 当前正式安装包仅提供 Windows x64。
- 多显示器和不同 DPI 的窗口定位尚未充分实测。
- 系统拖拽能否被特定 AI 客户端接收取决于目标程序，剪贴板是始终可用的兜底。
- 索引需要手动重建，尚未实现文件监听自动增量更新。

## 许可

本项目源代码采用 [MIT License](LICENSE)。界面中的 Remix Icon 遵循 `Remix Icon License v1.0`，原文见 [LICENSES/Remix-Icon.txt](LICENSES/Remix-Icon.txt)；应用图标为项目原创。完整第三方说明见 [NOTICE](NOTICE)。
