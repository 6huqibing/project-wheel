# 项目轮盘 · Project Wheel

把本地项目、技能包和 GitHub 公开仓库放进同一个轮盘。选中本地项目后，可把项目卡片拖进 AI 对话，或用剪贴板粘贴；无需登录即可搜索 GitHub 仓库，发现值得借鉴的项目。

## 下载与运行

前往 [Releases](https://github.com/6huqibing/project-wheel/releases/latest) 下载 Windows 版本：

- **便携版**：下载后无需解压，直接双击 `项目轮盘-1.1.0-x64-portable.exe` 运行，无需安装。
- **安装版**：双击 `项目轮盘-1.1.0-x64-setup.exe`，按向导安装。

### 多平台与移动安装

- **macOS**：提供 DMG 与 ZIP 构建，由 macOS CI 生成；当前未做 Apple 代码签名和公证。
- **Linux**：提供 x64 AppImage 与 ZIP 构建，由 Linux CI 生成。
- **Android / iOS / HarmonyOS 浏览器**：打开 https://project-wheel-8bhyjtfhzt8.qoder.zone ，使用浏览器菜单中的“安装应用”或“添加到主屏幕”。PWA 支持离线应用外壳，GitHub 搜索仍需联网。
- 当前未生成 iOS `.ipa` 或 HarmonyOS `.app` 原生签名包；这类包必须分别在 macOS/Xcode 与 DevEco Studio 环境中签名构建。

### 未签名与 SmartScreen 提示

当前发布包未进行代码签名。首次运行时，Windows SmartScreen 可能提示“Windows 已保护你的电脑”或阻止未知发布者的应用。请仅从上述 Releases 页面下载，并按下面的说明核对 SHA256；确认来源和校验值一致后，再选择“更多信息”→“仍要运行”。

### 校验 Release 文件

在 PowerShell 中进入下载目录，计算安装包的 SHA256：

```powershell
Get-FileHash .\项目轮盘-1.1.0-x64-setup.exe -Algorithm SHA256
```

将输出值与 Release 页面公布的 SHA256 值逐字符比较（不区分大小写）；便携版将文件名换成对应的 `portable.exe`。两者一致才表示文件与发布者公布的内容相同。SHA256 用于完整性校验，不代表代码签名或发布者身份认证。

首次启动会自动探测常见项目目录。扫描只读，不会修改或执行项目文件。软件不会上传本地项目内容。

## 功能

- **缩小 / 放大双视图**：缩小显示齿轮，放大统一为从左到右的卡片多视图。
- **GitHub 免登录搜索**：输入即搜、取消旧请求，支持 Star / 最近更新排序、分页和默认浏览器打开。
- **GitHub 技能库**：把公开仓库保存为技能引用，支持检索、移除和打开仓库。
- **本地项目添加**：放大视图选择目录，只读扫描并合并到项目库。
- **本地加权检索**：中文 2-gram + 英文词，支持“哪个项目用了某技能”的反查。
- **三档项目载荷**：摘要卡片、关键文件正文、全量源码快照；带 token 粗估和截断说明。
- **项目 ZIP 包**：导出源码快照和 `START-HERE.md`，拖入支持附件的 AI 对话栏；默认排除凭证与敏感内容。
- **纯文本跨应用拖拽**：把完整 Markdown 文本拖进 AI 客户端，并同步剪贴板；不生成文件附件。
- **有限范围自动发现**：只检查主目录顶层和常见项目父目录的一级子目录，最多收录 60 个目录。
- **安全边界**：IPC 仅接受应用主页面的请求；配置、拖拽路径和外部链接均有白名单校验。

## 隐私说明

本地扫描只读取用户添加的根目录，应用写入仅限：

- `%APPDATA%/project-wheel`：配置与索引；
- 系统临时目录：项目 ZIP 使用私有权限写入 `bundle-*.zip`，5 分钟过期并在退出时清理；同时清理旧版本遗留的 `card-*.md`。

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
npm run smoke:ci  # 无显示器的 Linux CI 冒烟（仅测试禁用沙箱）
npm run dist      # 构建 Windows 便携版与 NSIS 安装版，输出到 release/
npm run dist:mac  # 在 macOS 上构建 DMG 与 ZIP
npm run dist:linux # 在 Linux 上构建 AppImage 与 ZIP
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
- 纯文本拖拽能否被特定 AI 客户端接收取决于目标程序，剪贴板是始终可用的兜底。
- 索引需要手动重建，尚未实现文件监听自动增量更新。

## 许可

本项目源代码采用 [MIT License](LICENSE)。界面中的 Remix Icon 遵循 `Remix Icon License v1.0`，原文见 [LICENSES/Remix-Icon.txt](LICENSES/Remix-Icon.txt)；应用图标为项目原创。完整第三方说明见 [NOTICE](NOTICE)。
