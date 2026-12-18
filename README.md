# 期末复习 AI 助教（Exam Prep Agent · V1.0.9）

面向中国大陆大学生的本地优先期末复习桌面工作台，采用 **「Windows 桌面端 Agent（Electron + React 19 + 本地 Python FastAPI Sidecar + SQLite/`sqlite-vec`）」 + 「阿里云轻量辅助后端（Go 1.23 `cloud_helper`）」** 架构：

- **本地资料库**：原件、预览、题目配图和个人索引保存在本机。向量检索会把文本片段发送到云端代理，启用模型时会发送相关内容。Office 本地转换失败时可能使用云端转换。
- **云端辅助服务**：管理账号、邀请码和配额，提供 `BAAI/bge-m3`（1024 维）向量化代理及 LibreOffice 转 PDF 兜底。
- **多供应商 BYOK + 模式 B 无 Key 可用**：支持 DeepSeek（`deepseek-flash` / `deepseek-v4-pro`）、OpenAI、Anthropic、Gemini 与自定义中转站；未配置任何 Key 时也可整理课件、本地检索并使用「一键复制打包提示词（模式 B）」。

[已发布版本与下载](https://github.com/linglanxin/exam-prep-agent/releases) · [v1.0.9 稳定性修复与验证](docs/v1.0.9稳定性修复.md)

## 1.0.9 稳定性修复

当前源码版本为 1.0.9，安装包以发布页实际列出的版本为准。

- 修复切换笔记时的保存冲突。打开导入的 Markdown 不再自动创建副本。
- 连续阅读支持在下一页划选，缩放时尽量保持阅读位置。文件夹增量扫描会跳过不可读子目录。
- 取消追问保留草稿。聊天图片默认以文字占位，联网核实失败时明确提示。
- 修复历史版本恢复、批注迁移、外部读取范围和客户端取消操作。资料库沿用 v7。

## 资料管理与升级

- 按文件夹、章节和标签整理资料，支持收藏、回收站、版本管理与跨课程查找。
- PDF 支持目录、文字查找、高亮、批注与对照阅读。可将选区摘到 Markdown 笔记，通过双向链接返回原文。
- 右栏问答可锁定资料范围、追问、停止和重试。概念题证据不足且无法联网核实时会明确提示。
- 在「API 设置」中检测官方 Codex CLI，通过独立 ChatGPT 登录启用右栏文字问答。外部 MCP 连接单独授权，仅共享选定版本的资料。详见 [MCP 使用说明](docs/P5A只读连接验收.md) 和 [客户端接入范围](docs/P5B右栏来源与终端验收.md)。
- 升级前退出旧版并保留数据目录副本。首次启动会为旧资料库创建本机升级快照，请预留足够空间。快照含私人资料，不要共享。[恢复步骤](docs/资料库升级验收.md)

## 导入课程资料

1. 在「学科广场」新建或打开一门课程，进入「三栏工作台」。
2. 在左栏点击「导入文件夹」，也可以把文件夹拖入导入区。程序递归读取本次选中的文件夹，跳过隐藏目录、临时文件和不支持的格式。单个文件上限为 50 MB。导入完成前请保持应用运行。
3. 目录如 `数据结构/第2章 线性表/笔记/总结.md` 会挂到「第2章 线性表」并归为笔记。程序会复用同级已有章节，保留手动分配。平铺文件按文件名、标题和正文线索归类。无法判断章节时，可在资料列表中右键调整分类或挂载章节。
4. 点击「选文件」可单独导入 UTF-8 编码的 `.md`、`.markdown`，也支持 ZIP 内的笔记。中栏可切换阅读和源码，支持表格、代码块和 LaTeX 公式。笔记作为一个连续页面参与检索，引用页码为 1。预览不会自动加载外链或本地图片。

文件夹导入是一次性操作，不会监听后续变更。可在重复导入时跳过已有资料或保留副本。未配置模型 Key 时使用本地规则分类，向量服务不可用时仍保留全文索引。

---

## 一、阿里云 ECS 部署指南（`cloud_helper`）

> 生产服务默认端口：`18090`，独立 Docker 桥接网段：`172.25.0.0/16`（避开已有容器端口及 `172.17`–`172.21` 网段）。

### 1. 放行安全组端口
在阿里云控制台 -> ECS 实例 -> **安全组规则** -> **入方向**，新增规则：
- 协议类型：`TCP`
- 端口范围：`18090/18090`
- 授权对象：`0.0.0.0/0`（或仅限校园网/指定来源 IP）

### 2. 配置服务端 `.env` 并一键启动
在服务器目录 `/opt/exam-prep-agent` 下准备 `.env`（可从 [.env.example](.env.example) 复制，权限设为 `chmod 600 .env`）：

```bash
SILICONFLOW_API_KEY=<你的硅基流动 API Key>
EMBEDDING_MODEL=BAAI/bge-m3
JWT_SECRET=<64位随机十六进制密钥>
ADMIN_BOOTSTRAP_TOKEN=<一次性首个管理员激活令牌>
CLOUD_HELPER_PORT=18090
MAX_UPLOAD_MB=50
DAILY_EMBED_QUOTA=500
DAILY_PDF_QUOTA=30
```

> **高并发切换付费加速模型**：当同时在线人数较多触发免费限流时，只需将 `.env` 中 `EMBEDDING_MODEL=BAAI/bge-m3` 改为 `EMBEDDING_MODEL=Pro/BAAI/bge-m3`，随后执行 `cd /opt/exam-prep-agent/cloud_helper && docker compose --env-file ../.env up -d` 即可零代码生效。

一键部署与健康检查：

```bash
cd /opt/exam-prep-agent/cloud_helper
bash deploy.sh
curl -fsS http://<YOUR_SERVER_IP>:18090/health
# 预期返回: {"status":"ok"}
```

### 3. 激活首个管理员账号（防抢注）
1. 启动桌面端客户端，登录页自动请求 `GET /api/auth/register-config`，检测到 `has_admin: false` 后显示 **「激活管理员」** 入口。
2. 输入管理员邮箱、密码与 `.env` 中的 `ADMIN_BOOTSTRAP_TOKEN` 完成注册，首个账号自动成为 `role = "admin"`，激活后该引导令牌机制立即永久失效。
3. 登录管理员控制台即可开关邀请码（默认开启 `require_invite_code = true`）、批量发放/作废邀请码、重置学生密码及查看磁盘与 LibreOffice 状态。

---

## 二、Windows `.exe` 安装包本地构建（V1 仅打包 Windows NSIS）

前置要求：本机安装 Node.js 20+ 与 Python 3.11+。

```powershell
# 1. 安装前端与 Electron 打包依赖
cd desktop/renderer
npm ci
cd ..
npm install

# 2. 一键编译 Electron + React 并生成 Windows NSIS 安装包
npm run dist:win
```

生成的安装包位于 `desktop/release/ExamPrepAgent-Setup-1.0.9-x64.exe`。开发环境下默认指向本地 `http://127.0.0.1:18090`；如需指向自建云服务器，请在启动或打包前设置环境变量 `CLOUD_HELPER_URL=http://<YOUR_SERVER_IP>:18090`（前端开发模式可通过 `VITE_CLOUD_HELPER_URL` 指定）。
