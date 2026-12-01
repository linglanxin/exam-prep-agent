# GEMINI_EXECUTION_PLAYBOOK.md — 中国大陆大学生期末复习 AI Agent 分步执行手册（v1.2 · 云端 Go + 本地 Python）

> **目标执行模型**：Google Gemini 4 Neon（兼容 Antigravity / Gemini CLI / Cursor / Claude Code 等 Agentic 编程环境）
> **使用方式**：将本文件置于项目根目录（可重命名为 `GEMINI.md` 或直接作为首轮上下文传入）。模型必须**严格按 Phase 0 → Phase 5 顺序串行执行**，每个阶段必须通过对应的 **Automated Verification Gate（自动验收门控）** 后，才允许进入下一阶段。

## 0. 全局铁律（NON-NEGOTIABLE CONSTRAINTS）

在编写任何一行代码前，必须将以下 9 条铁律锁定为最高优先级约束，任何阶段均不得违反：

1. **产品架构分离**：本项目为 **「本地桌面端 Agent（Electron + React/TypeScript + 本地 Python 3.11 FastAPI Sidecar + SQLite/`sqlite-vec`）」 + 「阿里云轻量辅助后端（`cloud_helper`，Go 1.23+ 单二进制服务）」**。所有课件原件、试卷、预览 PDF、裁剪配图与个人向量库 **100% 存储在学生本地硬盘**；云端仅存用户账号、邀请码开关，并提供带配额限制的无状态 `bge-m3` 向量代理与备用 LibreOffice 转 PDF 接口（转完立即删除临时文件）。

2. **禁止使用退役 DeepSeek 模型名**：默认供应商 DeepSeek 下，代码中**一律使用 `deepseek-flash` 与 `deepseek-v4-pro`**，严禁出现已退役的 `deepseek-chat` 和 `deepseek-reasoner`。

3. **禁止本地/云端加载重型 Embedding 模型**：向量化统一调用硅基流动 `BAAI/bge-m3`（1024 维，经 `cloud_helper` 代理转发，支持环境变量一键切 `Pro/BAAI/bge-m3`），**严禁引入 `torch` 或 `sentence-transformers`**。

4. **管理员防抢注与默认邀请码保护**：`system_settings['require_invite_code']` **初始化默认值为 `true`（开启）**；首个管理员账号**禁止**靠“谁先注册谁当”，必须通过部署环境 `.env` 中配置的 `ADMIN_BOOTSTRAP_TOKEN` 验证激活首个 `role = "admin"` 账号，激活后该引导机制自动失效；后续普通注册严格受邀请码开关控制。

5. **多供应商 BYOK + 模式 B 无 Key 可用**：桌面端支持配置 DeepSeek（默认）、OpenAI、Anthropic、Gemini 与自定义 `base_url` 中转站（密钥 Fernet 加密存本机）；未配置任何 Key 时，软件不得阻塞启动，必须支持本地文本资料整理、云端 `bge-m3` 检索以及 **「一键生成打包提示词（Mode B）」**。

6. **概念问答未命中时强制以联网核实为主**：`concept` 模式下，本校资料检索分 `< 0.45` 时，**禁止仅凭模型自带世界知识作答，必须优先自动调用联网搜索工具核实公开权威资料**，并在回答顶部输出 `[⚠ 本校已导入资料未涵盖 · 以下基于联网核实补充，考试口径请以老师为准]` 及可点击链接；若当前供应商不支持联网工具，直接返回明确提示。

7. **ISBN 模块合规红线**：ISBN 扫码/输入仅允许查询公开图书元数据与章节目录（查不到时走“拍目录页 OCR”或“已上传课件反推章节”），**严禁编写任何爬取盗版电子书站点的逻辑**。

8. **严格控制 V1 范围**：V1 **仅开发 Windows 桌面端（`.exe`）三栏工作台**；macOS 打包、移动端适配、学习通/雨课堂浏览器插件、一键导出考前速成清单、错题变式题生成均属于 V2/V3，**本轮严禁提前实现**。

9. **Git 与 Worktree 串行隔离开发铁律**：`main` 分支必须始终保持可构建、可测试的干净状态。除 Phase 0 初始化外，**严禁直接在 `main` 分支上编写未验证代码**；每个 Phase 必须严格串行通过 `git worktree` 在独立目录与分支（`feat/phase-X-<name>`）中开发，通过自动验收门控并提交规范 Commit 后，再合并回 `main` 并清理对应 Worktree。严禁将 `.env`、密钥、`*.db` 或本地测试课件提交进 Git。

### Git & Worktree 标准工作流（Phase 1 → Phase 5 严格串行执行）

```
# 1. 开始某个 Phase 前，从最新的 main 切出独立 Worktree 与分支
git worktree add .worktrees/phase-1 -b feat/phase-1-cloud-helper main

# 2. 进入该 Worktree 目录完成本阶段编码、测试与 Automated Gate 验证
cd .worktrees/phase-1
git add -A && git commit -m "feat(phase-1): implement cloud_helper auth, bge-m3 proxy and pdf converter"

# 3. 验收通过后回到主工作区合并回 main 并清理 Worktree
cd ../..
git checkout main
git merge --no-ff feat/phase-1-cloud-helper -m "merge: complete phase 1 cloud_helper"
git worktree remove .worktrees/phase-1
git branch -d feat/phase-1-cloud-helper

```

## Phase 0：仓库初始化与共享契约锁定

### 执行任务

1. 创建如下 Monorepo 目录结构：

   ```
   exam-prep-agent/
   ├── cloud_helper/            # 阿里云 ECS 轻量辅助服务端 (Go 1.23+ Gin + 纯 Go SQLite + Docker)
   ├── desktop/
   │   ├── electron/            # Electron 主进程（拉起本地 Python Sidecar + 注入随机 X-Local-Token）
   │   ├── renderer/            # React 19 + Vite + TypeScript + Tailwind + Shadcn/ui
   │   └── local_agent/         # 本地 Python 3.11 FastAPI Sidecar (127.0.0.1:18765)
   └── shared/
       └── schemas.md           # 锁定的接口契约（含完整字段、错误码与结构化引用 Schema）
   
   ```

2. **编写并锁定 `shared/schemas.md`**：必须写出具体 JSON 请求/响应字段、统一错误码格式 `{error_code, message, detail?}`，并明确锁定：

   * 聊天结构化引用格式：`sources: [{ref_id: "S1", material_id, filename, preview_page_no, chunk_id, snippet}]`（模型正文仅输出 `[S1]`、`[S2]`，严禁靠正则解析文件名与页码）；

   * 异步上传任务状态格式：`{task_id, status: "pending"|"running"|"done"|"failed", progress_pct, stage, error?}`；

   * 受控本地文件流路径格式：`/local/files/preview/{material_id}` 与 `/local/files/figure/{question_id}/{idx}`（数据库仅存相对路径）。

3. 编写 `cloud_helper/go.mod`（Go 1.23+，推荐 `gin-gonic/gin`、`modernc.org/sqlite` 纯 Go 无 CGO 驱动、`golang-jwt/jwt/v5`、`golang.org/x/crypto/bcrypt`）、`desktop/local_agent/requirements.txt`、`desktop/renderer/package.json` 及 `.env.example`（包含 `SILICONFLOW_API_KEY`、`EMBEDDING_MODEL=BAAI/bge-m3`、`JWT_SECRET`、`ADMIN_BOOTSTRAP_TOKEN`、`ENCRYPTION_KEY`、`MAX_UPLOAD_MB=50`、`DAILY_EMBED_QUOTA=500`、`DAILY_PDF_QUOTA=30`）。

4. 编写 `cloud_helper/Dockerfile`（**多阶段构建**：`golang:1.23` 编译静态二进制，运行阶段基于 `debian:bookworm-slim` 仅安装二进制、`libreoffice-writer`、`libreoffice-impress` 与 `fonts-noto-cjk`）与 `cloud_helper/docker-compose.yml`。

5. 初始化 Git 仓库与 `.gitignore`：执行 `git init -b main`；在 `.gitignore` 中排除 `.env`、`.env.*`、**保留 `!.env.example`**、`*.db`、`*.sqlite*`、`node_modules/`、`__pycache__/`、`.venv/`、`.worktrees/`、`dist/`、`subjects/`；提交首个基线 Commit：`chore(phase-0): init monorepo skeleton and shared contracts`。

### Automated Verification Gate 0（Agent 自动执行）

* \[ \] 目录结构完整生成，`shared/schemas.md` 包含上述 3 类核心 JSON Schema 与错误码定义。

* \[ \] `cloud_helper` 可通过 `go mod tidy`，`desktop/local_agent/requirements.txt` **不包含** `torch`、`sentence-transformers`、`transformers`。

* \[ \] `desktop/renderer` 可成功执行 `npm install` 无报错。

* \[ \] `git status` 干净，`main` 分支已有 Phase 0 初始 Commit，且 `.env.example` 未被 `.gitignore` 误忽略。

## Phase 1：构建阿里云轻量辅助后端（`cloud_helper` · Go 1.23+）

### 执行任务

在独立 Worktree `.worktrees/phase-1` 中使用 Go 实现 `cloud_helper/cmd/server/main.go` 与 `cloud_helper/internal/` 以下模块：

1. **数据库、认证与防抢注管理模块（`internal/auth` & `internal/admin`）**：

   * 使用纯 Go SQLite 驱动（`modernc.org/sqlite`，持久化至挂载卷 `/data/cloud_helper.db`）建表：`system_settings`（**初始化默认写入 `require_invite_code = true`**）、`invite_codes`、`users`、`usage_quotas`（按用户与日期记录调用次数）。

   * `GET /api/auth/register-config`（公开）：返回 `{"require_invite_code": bool, "has_admin": bool}` 供前端注册页动态渲染邀请码输入框与管理员激活入口。

   * `POST /api/auth/register`：邮箱 + 密码（bcrypt 哈希），**V1 不发 SMTP 邮件验证码**，校验邮箱格式及主流邮箱后缀白名单（`qq.com`、`163.com`、`126.com`、`yeah.net`、`gmail.com`、`outlook.com`、`hotmail.com`、`live.com`、`icloud.com` 以及教育邮箱 `*.edu.cn` / `*.edu`）。

     * **首个管理员激活**：仅当 `users` 表为空且请求体携带的 `bootstrap_token` 与环境变量 `ADMIN_BOOTSTRAP_TOKEN` 严格匹配时，跳过邀请码并创建首个 `role = "admin"` 账号；否则在无管理员时拒绝注册。

     * **常规用户注册**：读取 `system_settings['require_invite_code']`，开启时原子校验并核销 `invite_codes`。

   * `POST /api/auth/login`：签发 JWT Token（含 `user_id`、`email`、`role`、`exp`）。

   * `GET/PUT /api/admin/settings/invite`、`POST /api/admin/invites/batch`、`DELETE /api/admin/invites/{code}`、`POST /api/admin/users/{email}/reset-password` 及 `GET /api/admin/system-status`（返回磁盘余量、LibreOffice 可用状态与邀请码开关）：**仅 `role == "admin"` 可访问**。

   * `GET /health`（公开）：**仅返回 `{"status": "ok"}`**，不暴露敏感系统信息。

2. **向量化代理模块（`internal/proxy/embedding.go`）**：

   * `POST /api/proxy/embeddings`（需 JWT 鉴权）：检查 `usage_quotas` 防止超每日配额（`DAILY_EMBED_QUOTA`），超限返回 `429`；使用 Go `net/http` 转发至 `https://api.siliconflow.cn/v1/embeddings`，模型读取 `EMBEDDING_MODEL`（默认 `BAAI/bge-m3`）；内置 **HTTP 429 指数退避重试**（2s / 4s / 8s）与每批最多 32 条文本分片。

3. **无状态转 PDF 兜底接口（`internal/converter/pdf.go`）**：

   * `POST /api/tools/convert-to-pdf`（需 JWT 鉴权，限制单文件 `≤ 50MB` 与单用户每日配额 `DAILY_PDF_QUOTA`）：使用缓冲大小为 1 的 Channel（`sem := make(chan struct{}, 1)`）保证单并发；将上传的 `.pptx`/`.docx` 写入 `/tmp/<uuid>/`，使用 `exec.CommandContext` + `context.WithTimeout(ctx, 45*time.Second)` 调用 `libreoffice --headless --convert-to pdf`（指定独立 `UserInstallation` 临时配置目录，超时强制杀掉进程组防卡死）；流式写回 PDF 后通过 `defer os.RemoveAll(tmpDir)` **彻底销毁临时目录**。

### Automated Verification Gate 1（Agent 自动执行）

* \[ \] 运行 `go test -v -race ./...`（使用 `httptest` mock 硅基流动接口与模拟转换命令）全部通过：

  1. `GET /api/auth/register-config` 正确返回默认 `require_invite_code: true`；

  2. 无 `ADMIN_BOOTSTRAP_TOKEN` 时无法抢注首个管理员；携带正确 Token 注册成功并成为 `admin`；

  3. 邀请码开启时无码注册返回 `403`，有效邀请码注册返回 `200` 且不可复用；关闭开关后无码注册返回 `200`；

  4. 超过单用户每日配额时 `/api/proxy/embeddings` 与 `/api/tools/convert-to-pdf` 返回 `429`；

  5. `pdf_convert_api` 在正常完成、超时强杀或异常退出后，`/tmp` 下不残留任何临时文件；

  6. `GET /health` 仅返回 `{"status": "ok"}`，`/api/admin/system-status` 非管理员返回 `403`。

* \[ \] 已在 `.worktrees/phase-1` 提交并 `--no-ff` 合并回 `main`，且已清理 `.worktrees/phase-1`。

## Phase 2：构建本地 Python Agent 内核（`desktop/local_agent`）

### 执行任务

在独立 Worktree `.worktrees/phase-2` 中实现本地 FastAPI 服务（监听 `127.0.0.1:18765`）：

1. **本地接口安全鉴权与受控文件流（`core/local_auth.py` & `api/files.py`）**：

   * 所有 `/local/*` 接口强制校验请求头 `X-Local-Token`（与启动环境变量 `LOCAL_API_TOKEN` 匹配）及 `Origin` 白名单（仅允许 Electron 渲染进程与本地开发端口），防止本机其他网页偷调本地服务。

   * 提供 `GET /local/files/preview/{material_id}` 与 `GET /local/files/figure/{question_id}/{idx}` 受控文件流接口（均校验 `X-Local-Token`），前端渲染器严禁直接拼接磁盘绝对路径。

2. **本地数据库与向量存储（`db/local_store.py`）**：

   * 在用户数据目录初始化 `local_agent.db`（SQLite + `sqlite-vec` 1024 维余弦检索 + FTS5 全文索引）。

   * 建表：`local_config`、`subjects`、`chapters`、`materials`、`knowledge_chunks`（记录对应 `preview_page_no`）、`exam_questions`（`figure_urls_json` 仅存相对路径）、`local_tasks`（异步任务进度表）。

3. **多供应商路由（`services/llm_router.py`）**：

   * 支持 5 种供应商：`deepseek`（默认：`deepseek-flash` / `deepseek-v4-pro` / DeepSeek OCR / DeepSeek Search）、`openai`、`anthropic`、`gemini`、`custom_openai`（自定义 `base_url` 与模型名）。

   * 提供 `PUT /local/settings/llm` 测试连通性并 Fernet 加密落库；未配 Key 时返回 `has_api_key: false` 不报错。

4. **ISBN 建课与三层目录兜底（`services/isbn_service.py`）**：

   * `POST /local/subjects/from-isbn`（查公开图书元数据，严禁盗版源，无目录返回 `needs_toc_fallback: true`）、`POST /local/subjects/{id}/chapters/from-photo`（拍目录页 OCR）及 `POST /local/subjects/{id}/chapters/induce`（由已上传课件反推章节树）。

5. **异步上传、安全解压、防 SSRF 链接导入与转 PDF 双保险**：

   * `POST /local/subjects/{id}/materials` 与 `POST /local/subjects/{id}/materials/from-url` **必须采用异步模式**：校验大小 `≤ 50MB` 后立即写入 `local_tasks` 返回 `{task_id}`，后台执行解析与切题，前端通过 `GET /local/tasks/{task_id}` 轮询进度（防大文件 HTTP 超时）。

   * **安全解压（`archive_importer.py`）**：流式读取 `.zip` 并实时累加实际写入字节数（`≤ 200MB`）、限制单包文件数（`≤ 200`），严格校验路径防止 Zip Slip（`..` 路径穿越）、拒绝符号链接，过滤 `__MACOSX` 与 `.DS_Store`。

   * **防 SSRF 公开链接导入（`url_importer.py`）**：仅允许 `http://` 与 `https://`，解析 DNS 后拦截回环、内网及链路本地 IP（`127.0.0.0/8`、`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`169.254.0.0/16`、`::1`），禁止重定向到内网 IP，设置 15 秒超时与 10MB 响应体上限。

   * **转 PDF 双保险（`converter.py`）**：Windows 优先调用本机 Office / WPS COM 接口无损转 PDF；失败回退调用 `cloud_helper` 的 `/api/tools/convert-to-pdf`，将预览 PDF 存于本地 `subjects/<id>/previews/`。

   * **双轨文本解析 + 资料整理 Agent + 带图题裁剪（`parser_classifier.py` & `question_splitter.py`）**：纯文本 Office/PDF 走本地库（无 Key 也能向量化）；扫描件与雨课堂截图走 DeepSeek OCR 或 Vision 模型；`deepseek-flash` JSON Mode 四分类与章节挂载；切题时使用 `Pillow` / `pypdfium2` 裁剪非文本插图存至 `subjects/<id>/figures/` 并将相对路径写入 `figure_urls_json`（同时提供手动重绑/修正图片接口）。

### Automated Verification Gate 2（Agent 自动执行 · 必须使用脚本自建样例与 Mock）

* \[ \] 编写测试 fixture 生成脚本（`tests/fixtures/make_samples.py`）自动生成测试用 `.pptx`、`.pdf`、合法与恶意 `.zip`（含路径穿越与垃圾文件）、模拟试卷图，并 **mock `cloud_helper` 向量接口与 LLM 接口**运行 `pytest`：

  1. 未带正确 `X-Local-Token` 访问 `/local/*` 与 `/local/files/*` 一律返回 `401`；

  2. 异步上传立即返回 `task_id`，轮询直至 `done`；恶意 Zip Slip 压缩包与内网 SSRF URL 被拦截报错；

  3. `knowledge_chunks` 成功写入 1024 维向量，`exam_questions` 的 `figure_urls_json` 为相对路径且能通过 `/local/files/figure/...` 正常读取；

  4. 无 API Key 状态下，纯文本导入与本地检索流程不崩溃。

* \[ \] 已在 `.worktrees/phase-2` 提交并 `--no-ff` 合并回 `main`，且已清理 `.worktrees/phase-2`。

## Phase 3：实现本校助教 Agent、结构化引用与离线刷题闭环（`tutor_agent.py`）

### 执行任务

在独立 Worktree `.worktrees/phase-3` 中实现：

1. **`POST /local/subjects/{id}/chat`（已配 API Key 的站内智能问答）**：

   * 使用本地 `sqlite-vec` + FTS5 混合检索限定 `subject_id` 的 Top-6 切片，按序编号为 `S1`–`S6`。

   * **结构化引用契约**：指令要求模型正文仅使用 `[S1]`、`[S2]` 引用标记；后端校验正文出现的所有 `[Sn]` 均在本次检索集合内，并随响应返回结构化 `sources: [{ref_id, material_id, filename, preview_page_no, chunk_id, snippet}]`，前端据此渲染可点击徽章（绝不靠正则解析文件名）。

   * **当 `mode == "concept"`**：

     * Top-1 综合得分 `>= 0.45`：主推理模型（默认 `deepseek-v4-pro`）严格依据 `S1`–`S6` 作答，返回 `badge: "local_slides"`。

     * Top-1 综合得分 `< 0.45`：禁止仅凭模型世界知识作答；若当前供应商支持联网搜索（如默认 DeepSeek），先调用联网搜索（拼接 `book_title + subject_name + query`）再整理输出，返回 `badge: "web_verified_supplement"`、橙色警告文案与 `web_sources` 链接数组；若当前供应商不支持联网工具，直接返回明确提示“当前所选 API 供应商不支持联网核实，请切换至支持联网的模型或补充对应课件”。

   * **当 `mode == "solve_problem"`**：

     * 严格执行三级阶梯：Step 1 检索本校课件与例题库 → Step 2 本校无答案且供应商支持联网时**自动静默调用联网搜索**（优先检索 CSDN、博客园等公开题解）→ Step 3 仍无结果则在**本校课件定理与符号约束下**调用推理模型完成完整推演，**确保输出明确的最终答案与结果**（带图题同步送入 Vision）；返回对应 `badge`（`local_slides` / `web_search` / `model_derived`）。

2. **`POST /local/subjects/{id}/prompt-pack`（模式 B：无 Key 一键打包提示词）**：

   * 无需用户 API Key，通过 `cloud_helper` 代理向量化问题并检索本地 Top-6 切片，拼接 **「本校助教系统提示词 + 命中课件原文（含页码） + 用户问题」** 返回纯文本。

3. **在线/离线双兼容防剧透刷题接口**：

   * `GET /local/subjects/{id}/questions`：默认剥离 `reference_answer_md` 防剧透；支持查询参数 `?reveal_cached=true`（仅用于单题点击“离线查看已缓存解析”），确保断网离线时学生既能做客观题本地判分，也能查阅已缓存的参考答案与历史批改解析，形成完整离线刷题闭环。

   * `POST /local/questions/{qid}/submit`：在线模式下联合题干、配图与关联课件由推理模型批改并落库缓存 `reference_answer_md` 与 `mastery_level`。

### Automated Verification Gate 3（Agent 自动执行 · 使用 Mock）

* \[ \] `pytest` 覆盖 5 条分支全部通过：

  1. 概念模式命中（`>= 0.45`）返回合法 `[S1]` 标记及结构化 `sources` 数组（含 `preview_page_no`）；

  2. 概念模式未命中（`< 0.45`）在 DeepSeek 供应商下触发联网搜索 mock 并返回 `web_verified_supplement` 与外链；在不支持联网的供应商下返回明确提示文案；

  3. 做题模式在本校无答案时自动静默走联网搜索及定理推演，最终输出非空答案；

  4. 无 API Key 调用 `/prompt-pack` 返回完整打包提示词；

  5. 刷题接口默认隐藏答案，传 `reveal_cached=true` 时离线可读已缓存解析。

* \[ \] 已在 `.worktrees/phase-3` 提交并 `--no-ff` 合并回 `main`，且已清理 `.worktrees/phase-3`。

## Phase 4：构建 Windows 桌面端三栏前端与 Electron 集成

### 执行任务

在独立 Worktree `.worktrees/phase-4` 中实现 `desktop/electron` 与 `desktop/renderer`：

1. **Electron 主进程与 Preload（`desktop/electron/main.ts` & `preload.ts`）**：

   * 启动时生成随机 32 字节 `LOCAL_API_TOKEN`，以环境变量拉起 `local_agent`（`127.0.0.1:18765`），通过 `preload` 安全注入渲染进程供 `lib/api.ts` 统一附加 `X-Local-Token` 请求头；窗口关闭时优雅回收子进程。

   * **7 天本地离线登录态缓存**：登录成功后加密缓存 JWT 与过期时间；断网无法连 `cloud_helper` 且缓存未超 7 天时，自动进入离线只读模式（顶部显示离线提示条），允许翻看本地 PDF 课件与离线刷已有题库（支持查看已缓存解析与客观题本地判分），仅禁用新文件上传与 AI 联网答疑。

2. **核心桌面端页面（React 19 + Tailwind + Shadcn/ui，专注 Windows 桌面宽屏）**：

   * **登录与注册页（`Login.tsx`）**：启动先请求 `GET /api/auth/register-config`，动态展示“邀请码”输入框或“首个管理员激活 Token”输入框。

   * **顶部 API Key 引导条（`ApiKeyBanner.tsx`）**、**API 设置页（`Settings.tsx`）**、**管理员控制台（`Admin.tsx`：邀请码开关、发码作废、重置学生密码、系统状态）**。

   * **学科广场（`Subjects.tsx`）**：「+ 新建课程」弹窗（`html5-qrcode` 扫 ISBN / 手动 ISBN / 拍目录页 / 手动建课）。

   * **桌面三栏工作台（`Workspace.tsx`）**：

     * 左栏（20%）：拖拽上传（单文件、`≤ 50MB .zip`、公开链接）+ 异步任务进度条轮询 + 章节树与四分类标签（右键改分类）+ 「根据课件归纳章节」按钮。

     * 中栏（40%）：`pdfjs-dist` 通过受控流 `/local/files/preview/{material_id}` 预览原件，响应外部页码跳转事件。

     * 右栏（40%）：模式切换（`问概念` / `解题目`）+ 粘贴截图/拍教材页 + `react-katex` 公式渲染（Markdown 必须经过安全 sanitize 防 XSS）+ 基于结构化 `sources` 渲染可点击 `[S1]` 徽章跳转中栏对应 `preview_page_no` + 「一键复制打包提示词（模式 B）」按钮。

   * **防剧透刷题页（`Quiz.tsx`）**：按章节/错题筛选，通过 `/local/files/figure/...` 同屏渲染题干 LaTeX 与裁剪原图，在线提交 AI 批改，离线支持客观题本地判分与展开已缓存解析。

### Verification Gate 4（拆分为 Agent 自动验收 + 人类手测清单）

**Agent 自动验收（必须全部通过）**：

* \[ \] `npm run build`（Vite + TypeScript 编译）零报错、零类型错误。

* \[ \] 运行前端自动化单测 / Playwright 组件测试（mock `local_agent`）：

  1. 登录页根据 `register-config` 正确切换邀请码字段；

  2. 点击聊天面板中的 `[S1]` 徽章后，状态回调正确将中栏 PDF 预览器的目标页码更新为 `sources[0].preview_page_no`；

  3. 断网模拟下自动进入离线模式，本地 PDF 预览与缓存题库解析可正常渲染；

  4. 渲染含 `<script>` 的恶意模型输出时被 sanitize 过滤，无 XSS 执行。

* \[ \] 已在 `.worktrees/phase-4` 提交并 `--no-ff` 合并回 `main`，且已清理 `.worktrees/phase-4`。

**人类手动验收清单（供开发者本机核对，不阻塞 Agent 推进）**：

* \[ \] 在 Windows 桌面启动 Electron 窗口，确认真实 PDF 滚轮翻页与点击 `[S1]` 跳转手感流畅。

## Phase 5：Windows `.exe` 打包与阿里云服务端上线准备

### 执行任务

在独立 Worktree `.worktrees/phase-5` 中完成：

1. 完善 `cloud_helper` 一键部署脚本（含 `.env` 模板检查，提示先配置 `ADMIN_BOOTSTRAP_TOKEN` 与 `SILICONFLOW_API_KEY`）。

2. 配置 Electron Builder 脚本（`desktop/package.json`），**V1 仅打包 Windows `.exe`（NSIS 安装包）**，暂不构建 macOS `.dmg`。

3. 编写根目录 `README.md`，说明：

   * 如何在阿里云 ECS（无域名，直接通过 `http://<YOUR_SERVER_IP>:<port>` 暴露，完成内存与磁盘清理优化后）启动 `cloud_helper` 并放行对应安全组端口；

   * 如何填写 `ADMIN_BOOTSTRAP_TOKEN` 激活首个管理员账号，以及如何填写 `SILICONFLOW_API_KEY`（含高并发切换 `Pro/BAAI/bge-m3` 方法）。

### Verification Gate 5（拆分为 Agent 自动验收 + 人类上线清单）

**Agent 自动验收（必须全部通过）**：

* \[ \] 全量代码静态扫描确认：零硬编码密钥、零退役 DeepSeek 模型名、零 `torch`/`sentence-transformers` 依赖、零非法电子书爬虫代码、`cloud_helper` 全量 `go test -race ./...` 与 `local_agent` 全量 `pytest` 通过。

* \[ \] 前端构建与 Electron 打包配置校验无语法/配置错误。

* \[ \] 已在 `.worktrees/phase-5` 提交并 `--no-ff` 合并回 `main`，`git worktree list` 仅保留主工作区，且为 V1 打上 `git tag v1.0.0`。

**人类上线验收清单（需阿里云服务器凭证，由开发者执行）**：

* \[ \] 在完成内存与磁盘优化后的阿里云 ECS 上执行 `docker compose up -d --build`，验证 `curl http://<YOUR_SERVER_IP>:<port>/health` 返回 `{"status": "ok"}`；

* \[ \] 在 Windows 本机执行 `npm run dist:win` 生成 `.exe` 安装包并完成首个管理员账号激活。

## 附录：给执行模型的单步汇报格式要求

每完成一个 Phase 后，请按以下格式向人类开发者汇报，等待确认或按指示推进下一阶段：

1. **本阶段已完成文件清单**（仅列核心路径）；

2. **Automated Verification Gate 执行结果**（贴出真实测试命令与输出，严禁伪造通过）；

3. **Git 与 Worktree 状态**（给出本阶段分支名、合并后的 `main` 最新 Commit Hash，以及 `git worktree list` 输出）；

4. **已知风险或需要人类提供的环境变量/决策点**。