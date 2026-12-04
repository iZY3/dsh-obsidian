# dsh-obsidian-studio

**Obsidian Vault Workspace Plugin for DeepSeek Harness (DSH)**  
**DeepSeek Harness 的 Obsidian 笔记工作台插件**

将本地 Obsidian 笔记库无缝接入 DeepSeek Harness：在左侧边栏提供 **Obsidian** 入口，自动发现系统中已存在的 Obsidian 库，并在主界面提供 **目录树 + Markdown 阅读/编辑器 + 内嵌原生 AI 对话** 的三栏协同工作台。

---

## ✨ 功能特性 (Features)

1. **侧边栏一键直达 (`sidebar.panellist`)**
   - 在 DSH 左侧导航栏注册原生 **Obsidian** 面板图标，点击即可在主视图切换至 Obsidian 工作台。
2. **自动发现与管理本地 Obsidian 库**
   - 自动解析系统全局 `obsidian.json` 配置（支持 Windows / macOS / Linux），列出本机所有已存在的 Obsidian 笔记库、笔记数量与最近修改时间。
   - 支持通过系统原生文件夹选择器或手动输入路径连接任意 Markdown 笔记目录。
3. **三栏分屏：边看笔记边与 AI 对话**
   - **左栏（文件树与全文搜索）**：支持多级文件夹展开/折叠、按文件名或正文内容搜索并展示匹配行内容、一键新建笔记。
   - **中栏（Markdown 阅读与源码编辑）**：
     - 支持 **阅读视图 / 分栏视图 / 编辑源码** 三种模式切换及 `Ctrl/Cmd + S` 快捷保存。
     - 切换笔记、切换库或新建笔记前，未保存的修改会提示 **保存后继续 / 放弃修改 / 取消**；保存期间继续输入的内容会保留为草稿。
     - 自动解析展示 YAML Frontmatter 属性标签、`#tags` 标签与 `[[WikiLinks]]` 双链引用。
     - 支持点击笔记内的 `[[双链]]` 直接在库内跳转或创建对应笔记。
     - 提供快捷 AI 协作栏：**AI 总结此笔记**、**AI 润色与结构优化**、**提取待办与行动项**，以及划选任意段落后一键 **向 AI 提问选中内容**。
   - **右栏（内嵌原生 DSH AI 对话栏）**：
     - 基于 `SessionProvider` 与 `conversation.content` 内嵌完整的 DSH 原生会话组件，自动关联该 Obsidian 库所在的工作区会话。
     - 支持在工作台内直接切换该库的历史对话、新建对话或一键切回全屏主对话界面。
4. **实时上下文同步与专属 AI 工具**
   - **动态上下文 (`obsidian:active-context`)**：当你在工作台打开笔记或划选文字时，当前库路径、笔记标题、Frontmatter、选中文本及正文内容会自动注入 AI 上下文，无需手动复制粘贴。
     - 上下文按 AI 会话隔离，包含当前未保存草稿；快捷 AI 操作会等待最新上下文同步成功。模板变量（如 `{{title}}`）作为笔记原文保留。
   - **Agent 工具**：
     - `obsidian_vaults`：列出、添加或移除已连接的 Obsidian 库（`list` / `add` / `remove`）。
     - `obsidian_notes`：查看目录树、读取、全文搜索、创建、覆盖更新、追加或移至 `.trash` 回收站（`list` / `read` / `write` / `append` / `create` / `search` / `delete`）。AI 修改笔记后前端界面自动同步刷新。

---

## 📦 目录结构 (Project Structure)

```text
.
├── package.json          # DSH Bundle 与 Client 模块声明
├── cordis.patch.yml      # Cordis 插件挂载配置
├── index.js              # Host 端：库发现、笔记读写服务、RPC 路由、AI 工具与动态上下文
├── client.js             # Client 端：侧栏入口、库浏览页、三栏笔记阅读编辑与内嵌 AI 对话
├── icon.svg              # 插件图标
├── locale/
│   ├── zh.json           # 中文元数据
│   └── en.json           # 英文元数据
└── LICENSE               # MIT 开源协议
```

---

## 🚀 安装方式 (Installation)

### 方式一：通过包名或 GitHub 地址直接安装（推荐）
在 DeepSeek Harness 左侧栏打开 **插件 (Plugins)** -> 点击右上角 **添加插件 (Add plugin)**，输入以下任一地址即可一键安装：
- **包名（发布至 npm 后）**：`dsh-obsidian-studio`
- **GitHub 简写**：`github:iZY3/dsh-obsidian`
- **Git 仓库地址**：`https://github.com/iZY3/dsh-obsidian.git`

也可以直接在 DSH 对话框中让 AI 安装：
> 帮我安装插件 `dsh-obsidian-studio`（或 `github:iZY3/dsh-obsidian`）

### 方式二：通过 DSH 插件市场（Discover）搜索安装
在 DSH **插件 -> 发现 (Discover)** 页面中添加市场索引源：
```text
https://raw.githubusercontent.com/iZY3/dsh-obsidian/main/market-index.json
```
即可在插件商店中直接搜索 `obsidian` 或 `dsh-obsidian-studio` 并点击安装。

### 方式三：本地目录安装
克隆本仓库到本地后，在 DSH 对话中由 AI 调用 `plugin_manager` 工具：
```json
{
  "action": "install_bundle",
  "target": "/path/to/Obsidian-plugin"
}
```

---

## 开发与测试

使用 Node.js 内置的测试运行器执行回归测试，无需安装额外依赖：

```sh
npm test
```

测试覆盖文件读写保护、回收站版本保留、会话上下文隔离，以及客户端的延迟响应、草稿保护和 AI 同步行为。客户端测试使用 React/Slot 与 RPC 测试桩，完整 DSH 界面仍需单独验收。

`context.sync` RPC 的设置和清理请求均须携带 `sessionId`；清理时发送 `{ "sessionId": "目标会话", "vaultPath": null }`，仅移除该会话的上下文。

---

## 📤 发布到 npm（维护者）

发布前可用 `npm pack --dry-run` 核对将被打包的文件（当前为 9 个文件、约 36 kB）。

### 方式一：交给 GitHub Actions 全自动发布（推荐）

仓库内置 [.github/workflows/publish.yml](.github/workflows/publish.yml)：推送 `v*` 标签时自动**跑测试 → 校验标签与 `package.json` 版本一致 → 校验打包清单 → 发布到 npm（带 provenance）→ 回读 npm 元信息**。连同**首次发布**也无需在本地输入 OTP。

**一次性准备**（约 2 分钟）：

1. 打开 https://www.npmjs.com/settings/~/tokens → **Generate New Token** → **Granular Access Token**
2. 权限选 **Read and write**，Packages 选 `All packages`，**务必勾选 `Bypass 2FA`**
3. GitHub 仓库 → **Settings → Secrets and variables → Actions** → **New repository secret**
   - Name: `NPM_TOKEN`
   - Secret: 上一步的 token

**之后每次发版只需两步**：

```sh
# 1. 改 package.json 的 version（例如 1.0.1），提交并推送
git commit -am "chore: release v1.0.1"
git push origin main

# 2. 打标签并推送（标签必须与 version 一致，否则工作流会报错并停止）
git tag v1.0.1
git push origin v1.0.1
```

也可以在 **Actions → Publish to npm → Run workflow** 手动触发，勾选 `dry-run` 先演练一次（不会真正发布）。

> 进阶：如果不想保存 token，可在 **npm 包设置 → Trusted Publisher** 中绑定本仓库与 `publish.yml`，然后删除 `NPM_TOKEN` Secret，工作流会自动改用 OIDC 发布。注意：Trusted Publisher 只能为**已存在于 npm 的包**配置，所以首次发布仍需 token 或手动。

#### ⚠️ 关于 npm「分阶段发布（Staged publishing）」

npm 现在对「绕过 2FA 的 token」限制直接发布：用这类 token 发布时，npm 会**先放一个 `0.0.0-stage` 占位版本**，真正的版本进入待审批状态，**需要维护者在 npm 网页上用 2FA 批准后才会正式上线**。

- 首次发布后若 `npm view dsh-obsidian-studio version` 显示 `0.0.0-stage`，属正常现象；
- 打开 https://www.npmjs.com/package/dsh-obsidian-studio → **Staged publishes** → **Approve**（或本地 `npm stage list` 找到 stage id 后 `npm stage approve <stage-id>`）；
- 批准后工作流末尾的校验步骤会显示 `✅ ... is live`；未批准时它只会给出 `::warning::`，不会把发布流程标红。

### 方式二：本地手动发布

```sh
npm login                                  # 登录 npm 账号
npm publish --access public --otp=<6位验证码>   # 账号开启 2FA 时必须带 OTP
npm view dsh-obsidian-studio version       # 核验已发布的版本
```

> 若持续返回 `403 ... Two-factor authentication or granular access token with bypass 2fa enabled is required`，说明用的是不支持 OTP 的 2FA 方式，请改用「方式一」里勾选了 **Bypass 2FA** 的 token。

> 发布后，`dsh-obsidian-studio` 即可在 DSH 的「插件 → 添加插件」中按包名直接安装，也可被插件市场索引 `market-index.json` 收录展示。

---

## 📄 开源协议 (License)

[MIT](./LICENSE)
