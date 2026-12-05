# 期末复习 AI 助教（Exam Prep Agent · V1.0.0）

面向中国大陆大学生的本地优先期末复习桌面工作台，采用 **「Windows 桌面端 Agent（Electron + React 19 + 本地 Python FastAPI Sidecar + SQLite/`sqlite-vec`）」 + 「阿里云轻量辅助后端（Go 1.23 `cloud_helper`）」** 架构：

- **数据 100% 留存本机**：所有课件原件、预览 PDF、裁剪题目配图与个人向量库均存储在学生本地硬盘，不上传云端。
- **云端极致轻量**：阿里云仅存储账号、邀请码与配额，并提供无状态 `BAAI/bge-m3`（1024 维）向量化代理及 LibreOffice 转 PDF 兜底（转完即删临时目录）。
- **多供应商 BYOK + 模式 B 无 Key 可用**：支持 DeepSeek（`deepseek-flash` / `deepseek-v4-pro`）、OpenAI、Anthropic、Gemini 与自定义中转站；未配置任何 Key 时也可整理课件、本地检索并使用「一键复制打包提示词（模式 B）」。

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

生成的安装包位于 `desktop/release/ExamPrepAgent-Setup-1.0.0-x64.exe`。开发环境下默认指向本地 `http://127.0.0.1:18090`；如需指向自建云服务器，请在启动或打包前设置环境变量 `CLOUD_HELPER_URL=http://<YOUR_SERVER_IP>:18090`（前端开发模式可通过 `VITE_CLOUD_HELPER_URL` 指定）。
