# Shared API Contracts & Locked Schemas (`shared/schemas.md`)

> **Version**: v1.0 (Locked in Phase 0)
> **Scope**: `cloud_helper` (Go 1.23+ / Gin) & `local_agent` (Python 3.11+ / FastAPI on `127.0.0.1:18765`) & `desktop/renderer` (React 19 + TypeScript)

---

## 1. Architecture & Global Security Invariants

1. **Data Separation**:
   - All study materials, preview PDFs, cropped question figures, and personal vector indexes (`local_agent.db` with `sqlite-vec` 1024-dim cosine + FTS5) reside **100% on the student's local disk** under the user data directory.
   - `cloud_helper` stores ONLY user accounts, invite settings/codes, and per-user daily quota counters (`cloud_helper.db`). Uploaded files for `/api/tools/convert-to-pdf` are processed in `/tmp/<uuid>/` and deleted immediately after streaming back the PDF.
2. **Locked Model & Embedding Names**:
   - Default DeepSeek provider models: `deepseek-flash` (lightweight/classification/JSON mode) and `deepseek-v4-pro` (main reasoning).
   - Embedding model: `BAAI/bge-m3` (1024 dimensions, configurable to `Pro/BAAI/bge-m3` via `EMBEDDING_MODEL`).
3. **Authentication & Transport Headers**:
   - `cloud_helper` protected routes require `Authorization: Bearer <jwt_token>`.
   - `local_agent` (`/local/*` including `/local/files/*`) requires:
     - `X-Local-Token: <32-byte-random-hex>` matching `LOCAL_API_TOKEN`.
     - `Origin` header matching the allowlist (Electron renderer origin / Vite localhost dev origin) when `Origin` is present.
     - Optional `X-Cloud-Token: <jwt_token>` forwarded by desktop renderer to synchronize cloud JWT for embedding proxy and PDF fallback conversion.
4. **Relative Path Storage Rule**:
   - Local SQLite tables (`materials`, `exam_questions`) MUST store ONLY relative paths (`subjects/<subject_id>/previews/<file>.pdf`, `subjects/<subject_id>/figures/<file>.png`). Absolute disk paths MUST NEVER be returned to the renderer.

---

## 2. Uniform Error Format & Canonical Error Codes

Every non-2xx response from both `cloud_helper` and `local_agent` MUST return JSON in this exact shape:

```json
{
  "error_code": "INVITE_CODE_REQUIRED",
  "message": "当前系统已开启邀请码注册，请输入有效邀请码",
  "detail": {
    "field": "invite_code"
  }
}
```

- `error_code` (`string`, required): Machine-readable UPPER_SNAKE_CASE identifier.
- `message` (`string`, required): Human-readable message suitable for UI toast/alert display.
- `detail` (`object | string | array | null`, optional): Extra structured diagnostics; omitted or `null` if unused.

### Canonical Error Code Registry

| HTTP Status | `error_code` | Service | Trigger Condition |
| :--- | :--- | :--- | :--- |
| `400` | `INVALID_REQUEST` | Both | Malformed JSON, missing required field, invalid query param |
| `400` | `INVALID_EMAIL_DOMAIN` | `cloud_helper` | Email format invalid or domain not in whitelist |
| `400` | `UNSAFE_ARCHIVE` | `local_agent` | Zip Slip (`..`), symlink entry, `> 200` files, or uncompressed `> 200MB` |
| `400` | `SSRF_BLOCKED` | `local_agent` | Non-HTTP(S) scheme, private/loopback/link-local IP, or unsafe redirect |
| `400` | `INVALID_ISBN` | `local_agent` | Malformed ISBN-10 / ISBN-13 |
| `401` | `UNAUTHORIZED` | `cloud_helper` | Missing, expired, or invalid JWT Bearer token |
| `401` | `INVALID_CREDENTIALS` | `cloud_helper` | Wrong email or password on login |
| `401` | `INVALID_LOCAL_TOKEN` | `local_agent` | Missing or mismatched `X-Local-Token` header |
| `403` | `ORIGIN_FORBIDDEN` | `local_agent` | Request `Origin` not in Electron/local dev allowlist |
| `403` | `ADMIN_REQUIRED` | `cloud_helper` | Non-admin user calling `/api/admin/*` |
| `403` | `ADMIN_NOT_BOOTSTRAPPED` | `cloud_helper` | `users` table is empty and valid `bootstrap_token` was not provided |
| `403` | `INVALID_BOOTSTRAP_TOKEN` | `cloud_helper` | `bootstrap_token` does not match `ADMIN_BOOTSTRAP_TOKEN` or admin already exists |
| `403` | `INVITE_CODE_REQUIRED` | `cloud_helper` | `require_invite_code = true` and `invite_code` missing |
| `403` | `INVALID_INVITE_CODE` | `cloud_helper` | Invite code does not exist, already used, or revoked |
| `404` | `NOT_FOUND` | Both | Target user, subject, material, task, question, or figure index not found |
| `403` | `MCP_SCOPE_DENIED` | `local_agent` | Invalid external read scope, revision or locator |
| `409` | `NOTE_CONFLICT` | `local_agent` | Note revision changed since opening |
| `409` | `EMAIL_ALREADY_EXISTS` | `cloud_helper` | Email already registered |
| `413` | `FILE_TOO_LARGE` | Both | Upload exceeds `MAX_UPLOAD_MB` (`50MB`) or URL body exceeds `10MB` |
| `422` | `VALIDATION_ERROR` | Both | Schema validation failed |
| `429` | `DAILY_EMBED_QUOTA_EXCEEDED` | `cloud_helper` | User exceeded `DAILY_EMBED_QUOTA` (`500` requests/day) |
| `429` | `DAILY_PDF_QUOTA_EXCEEDED` | `cloud_helper` | User exceeded `DAILY_PDF_QUOTA` (`30` conversions/day) |
| `429` | `UPSTREAM_RATE_LIMITED` | `cloud_helper` | SiliconFlow 429 persisted after 2s / 4s / 8s retries |
| `502` | `UPSTREAM_ERROR` | Both | SiliconFlow, LLM provider, or `cloud_helper` proxy returned bad gateway |
| `503` | `PROVIDER_NO_WEB_SEARCH` | `local_agent` | Concept miss (`< 0.45`) and configured provider lacks web search |
| `504` | `PDF_CONVERSION_TIMEOUT` | `cloud_helper` | LibreOffice headless exceeded 45s timeout and was killed |
| `500` | `INTERNAL_ERROR` | Both | Unhandled server error |

---

## 3. Core Locked Schemas (Cross-Layer Contracts)

### 3.1 Structured Chat Citation Schema (`sources`, `web_sources`, `badge`)

Used by `POST /local/subjects/{id}/chat`:

- **Citation Rule**: The LLM prompt instructs the model to cite ONLY using `[S1]`, `[S2]`, ... inside `answer_md`. The backend validates that every `[Sn]` token appearing in `answer_md` corresponds to an element in `sources`. The renderer MUST build clickable page-jump badges strictly from `sources` and MUST NEVER parse filenames or page numbers from prose with regex.

```json
{
  "answer_md": "快速排序的平均时间复杂度为 $O(n \\log n)$ [S1]，最坏情况下退化为 $O(n^2)$ [S2]。",
  "badge": "local_slides",
  "top_score": 0.82,
  "warning_banner": null,
  "sources": [
    {
      "ref_id": "S1",
      "material_id": "mat_01J...",
      "filename": "第05章_内部排序.pptx",
      "preview_page_no": 14,
      "chunk_id": "chk_01J...",
      "snippet": "快速排序基于分治思想，平均时间复杂度 O(n log n)..."
    },
    {
      "ref_id": "S2",
      "material_id": "mat_01J...",
      "filename": "第05章_内部排序.pptx",
      "preview_page_no": 16,
      "chunk_id": "chk_02J...",
      "snippet": "当输入序列基本有序时，枢轴划分极不均衡，最坏时间复杂度 O(n^2)..."
    }
  ],
  "web_sources": []
}
```

- `badge` enum:
  - `"local_slides"` — Answered from local course materials (`concept` with `top_score >= 0.45`, or `solve_problem` Step 1 hit).
  - `"web_verified_supplement"` — `concept` mode with `top_score < 0.45` and web search verified. `warning_banner` MUST equal:
    `"[⚠ 本校已导入资料未涵盖 · 以下基于联网核实补充，考试口径请以老师为准]"`
  - `"web_search_unavailable"` — `concept` mode with `top_score < 0.45` and search unavailable, declined, failed or empty.
  - `"web_search"` — `solve_problem` Step 2 hit via authorized web search.
  - `"model_derived"` — `solve_problem` Step 3 derivation under local course theorems & symbols.
- `web_sources` item shape:
  ```json
  {
    "title": "快速排序时间复杂度推导 - 博客园",
    "url": "https://www.cnblogs.com/example/p/123456.html",
    "snippet": "平均时间复杂度推导..."
  }
  ```

### 3.2 Async Upload & Import Task Status Schema (`local_tasks`)

Returned immediately (`HTTP 202 Accepted`) by `POST /local/subjects/{id}/materials` and `POST /local/subjects/{id}/materials/from-url`, and polled via `GET /local/tasks/{task_id}`:

**Enqueue Response (`202 Accepted`)**:
```json
{
  "task_id": "task_01J9X...",
  "status": "pending",
  "progress_pct": 0,
  "stage": "queued"
}
```

**Poll Response (`200 OK` on `GET /local/tasks/{task_id}`)**:
```json
{
  "task_id": "task_01J9X...",
  "status": "running",
  "progress_pct": 65,
  "stage": "embedding_chunks",
  "material_ids": ["mat_01J..."],
  "error": null
}
```

- `status` enum: `"pending"` | `"running"` | `"done"` | `"failed"`
- `progress_pct`: `integer` (`0` to `100`)
- `stage`: `string` (e.g., `"queued"`, `"validating_archive"`, `"fetching_url"`, `"converting_pdf"`, `"parsing_text"`, `"classifying"`, `"embedding_chunks"`, `"splitting_questions"`, `"completed"`, `"failed"`)
- `material_ids`: `string[]` (populated when materials are created)
- `error`: `null` or standard Error Object `{ "error_code": string, "message": string, "detail"?: any }` when `status == "failed"`.

### 3.3 Controlled Local File Stream Endpoints

Renderer MUST access local PDFs and cropped figures exclusively via authenticated stream endpoints (never via `file://` or absolute disk paths):

- `GET /local/files/preview/{material_id}`
  - Headers: `X-Local-Token: <token>`
  - Markdown returns `text/markdown` from the original with a single logical page. For Markdown, `preview_rel_path` equals `raw_rel_path`.
  - `200 OK`: `Content-Type: application/pdf`, `Accept-Ranges: bytes` (streams `subjects/<subject_id>/previews/<material_id>.pdf`).
- `GET /local/files/figure/{question_id}/{idx}`
  - Headers: `X-Local-Token: <token>`
  - Path params: `question_id` (`string`), `idx` (`integer`, 0-based index into `exam_questions.figure_urls_json`).
  - `200 OK`: `Content-Type: image/png` (or `image/jpeg`), streams `subjects/<subject_id>/figures/<filename>`.

---

## 4. `cloud_helper` API Contracts (Go Service)

### 4.1 Health & Auth Configuration

- `GET /health` (Public)
  - `200 OK`:
    ```json
    { "status": "ok" }
    ```
    *(MUST NOT expose disk, DB, or version metadata.)*

- `GET /api/auth/register-config` (Public)
  - `200 OK`:
    ```json
    {
      "require_invite_code": true,
      "has_admin": false
    }
    ```

- `POST /api/auth/register` (Public)
  - Allowed email domains: `qq.com`, `163.com`, `126.com`, `yeah.net`, `gmail.com`, `outlook.com`, `hotmail.com`, `live.com`, `icloud.com`, `*.edu.cn`, `*.edu`.
  - Request:
    ```json
    {
      "email": "student@pku.edu.cn",
      "password": "StrongPassword123!",
      "invite_code": "INV-ABCD-1234",
      "bootstrap_token": null
    }
    ```
  - Rules:
    - If `users` table is empty: MUST match `bootstrap_token == ADMIN_BOOTSTRAP_TOKEN`, creating first `role: "admin"` user and bypassing `invite_code`; otherwise returns `403 ADMIN_NOT_BOOTSTRAPPED` / `INVALID_BOOTSTRAP_TOKEN`.
    - Once `has_admin == true`: `bootstrap_token` is permanently disabled (`403 INVALID_BOOTSTRAP_TOKEN` if supplied when trying to gain admin); standard registration checks `system_settings['require_invite_code']` (`true` by default) and atomically consumes `invite_codes`.
  - `200 OK`:
    ```json
    {
      "user_id": "usr_01J...",
      "email": "student@pku.edu.cn",
      "role": "student"
    }
    ```

- `POST /api/auth/login` (Public)
  - Request:
    ```json
    {
      "email": "student@pku.edu.cn",
      "password": "StrongPassword123!"
    }
    ```
  - `200 OK`:
    ```json
    {
      "access_token": "eyJhbGciOiJIUzI1NiIs...",
      "token_type": "bearer",
      "expires_at": "2026-12-08T21:30:00Z",
      "user": {
        "user_id": "usr_01J...",
        "email": "student@pku.edu.cn",
        "role": "student"
      }
    }
    ```

### 4.2 Admin Endpoints (`role == "admin"` Required)

- `GET /api/admin/settings/invite`
  - `200 OK`: `{ "require_invite_code": true }`
- `PUT /api/admin/settings/invite`
  - Request: `{ "require_invite_code": false }`
  - `200 OK`: `{ "require_invite_code": false }`
- `POST /api/admin/invites/batch`
  - Request: `{ "count": 10, "prefix": "FALL26" }`
  - `200 OK`: `{ "codes": ["FALL26-8F2A9C", "..."] }`
- `DELETE /api/admin/invites/{code}`
  - `200 OK`: `{ "deleted": true, "code": "FALL26-8F2A9C" }`
- `POST /api/admin/users/{email}/reset-password`
  - Request: `{ "new_password": "TempPassword123!" }`
  - `200 OK`: `{ "email": "student@pku.edu.cn", "reset": true }`
- `GET /api/admin/system-status`
  - `200 OK`:
    ```json
    {
      "require_invite_code": true,
      "libreoffice_available": true,
      "disk_free_bytes": 21474836480,
      "total_users": 12,
      "embedding_model": "BAAI/bge-m3"
    }
    ```

### 4.3 Stateless Embedding Proxy & PDF Converter (JWT Required)

- `POST /api/proxy/embeddings`
  - Request (max 32 items per request, or chunked in batches of 32 internally):
    ```json
    {
      "inputs": ["二叉树的前序遍历定义...", "红黑树性质..."]
    }
    ```
  - `200 OK`:
    ```json
    {
      "model": "BAAI/bge-m3",
      "dimensions": 1024,
      "embeddings": [[0.0123, -0.0456]],
      "quota_remaining": 498
    }
    ```

- `POST /api/tools/convert-to-pdf` (`multipart/form-data`, field `file`, `<= 50MB`, `.pptx`/`.ppt`/`.docx`/`.doc`)
  - `200 OK`: Binary `application/pdf` stream (`Content-Disposition: attachment; filename="converted.pdf"`).

---

## 5. `local_agent` API Contracts (Python Sidecar `127.0.0.1:18765`)

All endpoints below require `X-Local-Token`.

### 5.1 Health & LLM BYOK Settings

- `GET /local/health`
  - `200 OK`: `{ "status": "ok", "has_api_key": false, "provider": "deepseek" }`

- `GET /local/settings/llm`
  - `200 OK`:
    ```json
    {
      "has_api_key": false,
      "provider": "deepseek",
      "base_url": "https://api.deepseek.com",
      "fast_model": "deepseek-flash",
      "reasoning_model": "deepseek-v4-pro",
      "supports_web_search": false,
      "api_key_masked": null
    }
    ```
  - `provider` enum: `"deepseek"` | `"openai"` | `"anthropic"` | `"gemini"` | `"custom_openai"`

- `PUT /local/settings/llm`
  - Request:
    ```json
    {
      "provider": "deepseek",
      "api_key": "sk-...",
      "base_url": null,
      "fast_model": "deepseek-flash",
      "reasoning_model": "deepseek-v4-pro",
      "supports_web_search": false,
      "test_connection": true
    }
    ```
  - `200 OK`:
    ```json
    {
      "saved": true,
      "connected": true,
      "has_api_key": true,
      "provider": "deepseek",
      "fast_model": "deepseek-flash",
      "reasoning_model": "deepseek-v4-pro",
      "supports_web_search": false,
      "api_key_masked": "sk-****1234"
    }
    ```

### 5.2 Subjects & Three-Tier Chapter Directory Fallback

- `GET /local/subjects`
  - `200 OK`:
    ```json
    {
      "subjects": [
        {
          "subject_id": "sub_01J...",
          "name": "数据结构",
          "book_title": "数据结构（C语言版）",
          "isbn": "9787302147510",
          "chapter_count": 8,
          "material_count": 12,
          "question_count": 45,
          "created_at": "2026-12-01T12:00:00Z"
        }
      ]
    }
    ```

- `POST /local/subjects` (Manual creation)
  - Request: `{ "name": "操作系统", "book_title": "计算机操作系统", "isbn": null, "chapters": [{ "title": "第一章 引论", "order_no": 1 }] }`
  - `201 Created`: Subject object with `chapters`.

- `POST /local/subjects/from-isbn` (Public metadata & TOC only; NO pirated book scraping)
  - Request: `{ "isbn": "9787302147510", "subject_name": "数据结构" }`
  - `200 OK`:
    ```json
    {
      "subject_id": "sub_01J...",
      "name": "数据结构",
      "book_title": "数据结构（C语言版）",
      "isbn": "9787302147510",
      "needs_toc_fallback": false,
      "chapters": [
        { "chapter_id": "ch_01J...", "title": "第1章 绪论", "order_no": 1, "parent_id": null }
      ]
    }
    ```
  - When public TOC is unavailable: returns `needs_toc_fallback: true` and `chapters: []`.

- `GET /local/subjects/{id}/chapters`
  - `200 OK`: `{ "subject_id": "sub_01J...", "chapters": [{ "chapter_id": "ch_01J...", "title": "第1章 绪论", "order_no": 1, "parent_id": null }] }`

- `POST /local/subjects/{id}/chapters/from-photo` (`multipart/form-data`, field `images` one or more TOC page photos)
  - `200 OK`: `{ "subject_id": "sub_01J...", "chapters": [{ "chapter_id": "ch_01J...", "title": "第1章 绪论", "order_no": 1, "parent_id": null }] }`

- `POST /local/subjects/{id}/chapters/induce` (Infer chapter tree from already-uploaded materials)
  - `200 OK`: `{ "subject_id": "sub_01J...", "chapters": [{ "chapter_id": "ch_01J...", "title": "第1章 绪论", "order_no": 1, "parent_id": null }] }`

### 5.3 Materials Upload, Classification & Figure Rebinding

- `POST /local/subjects/{id}/materials` (`multipart/form-data`: `file` `<= 50MB`, optional `chapter_id`, optional `category`, optional `relative_path`)
  - For directory import, send one request per file with a relative path including the selected root and filename. This is organizational metadata only. The local agent reuses or appends chapters and uses explicit category directories as hints. Absolute paths and traversal are rejected.
  - Supported files: `.md`, `.markdown` (UTF-8, optional BOM), `.pdf`, `.pptx`, `.ppt`, `.docx`, `.doc`, `.png`, `.jpg`, `.jpeg`, `.zip` (safe streaming extract: `<= 200MB`, `<= 200` files, no Zip Slip, no symlinks, skips `__MACOSX` & `.DS_Store`).
  - `202 Accepted`: Async Task Status schema (§3.2).

- `POST /local/subjects/{id}/materials/from-url`
  - Request: `{ "url": "https://example.edu.cn/slides/ch1.pdf", "chapter_id": null }`
  - `202 Accepted`: Async Task Status schema (§3.2).

- `GET /local/tasks/{task_id}`
  - `200 OK`: Async Task Status schema (§3.2).

- `GET /local/subjects/{id}/materials`
  - `200 OK`:
    ```json
    {
      "materials": [
        {
          "material_id": "mat_01J...",
          "subject_id": "sub_01J...",
          "chapter_id": "ch_01J...",
          "filename": "第05章_内部排序.pptx",
          "category": "slides",
          "raw_rel_path": "subjects/sub_01J.../raw/mat_01J....pptx",
          "preview_rel_path": "subjects/sub_01J.../previews/mat_01J....pdf",
          "page_count": 42,
          "status": "ready",
          "preview_error": null,
          "created_at": "2026-12-01T12:10:00Z"
        }
      ]
    }
    ```
  - `category` enum: `"textbook"` | `"slides"` | `"exam_paper"` | `"examples"` | `"syllabus"` | `"notes"`

- `PATCH /local/materials/{material_id}`
  - Request: `{ "category": "exam_paper", "chapter_id": "ch_02J..." }`
  - `200 OK`: Updated material object.

- `POST /local/materials/{material_id}/regenerate-preview`
  - Native Markdown previews read the original and return unchanged metadata here.
  - Re-converts the material's original file to preview PDF (validating non-empty page count) and updates `page_count`, `status`, and `preview_error`.
  - `200 OK`: Updated material object.

- `DELETE /local/materials/{material_id}`
  - Cascade-deletes `materials`, `knowledge_chunks`, `knowledge_chunks_vec`, `knowledge_chunks_fts`, and `exam_questions` rows plus disk files (raw file, preview PDF, and unreferenced cropped figures).
  - `200 OK`: `{ "deleted": true, "material_id": "mat_01J...", "deleted_chunks": 12, "deleted_questions": 3, "deleted_files": 5 }`

- `PUT /local/questions/{question_id}/figures` (Manual figure rebinding/correction)
  - Request: `{ "figure_rel_paths": ["subjects/sub_01J.../figures/q_01_0.png"] }`
  - `200 OK`: `{ "question_id": "q_01J...", "figure_count": 1, "figure_urls": ["/local/files/figure/q_01J.../0"] }`

#### Library management additions (P1)

- Material objects also expose revision_id (stable opaque string), display_name (optional title), folder (relative virtual path, empty at root), tags (string array), favorite and trashed (boolean). filename remains original. Default lists, counts, preview, quiz and retrieval exclude trashed resources. GET /local/subjects/{id}/materials?trashed=true lists only recoverable items. DELETE remains permanent.
- Multipart uploads may set import_mode to auto (default), review (desktop) copy (explicit independent copy) or revision (requires replace_id and expected_revision from the changed item; non-ZIP only). Revision mode keeps the original material_id, archives the old content including questions as a recoverable independent copy in trash, and fails closed with INVALID_REQUEST if the target changed. No automatic replacement. An unchanged same-course source is reused before processing unless copy is requested. Review mode also pauses on a changed source or matching content elsewhere for individual non-ZIP uploads. Terminal task status done with stage duplicate, changed or matching_content returns existing material_ids without creating a new item. Stage completed means newly imported. ZIP members use their own source paths; mixed archives report completed.
- PATCH /local/subjects/{id}/semester accepts {semester: string}, max 60 characters, empty clears. Course lists include optional semester. Returns {semester: string}.
- PATCH /local/subjects/{id}/library accepts material_ids (nonempty, max 500) and optional folder, tags, favorite, trashed, display_name. Changes apply atomically within one course. Empty display_name clears alias. Returns {updated: integer}. Unknown IDs return 404 NOT_FOUND. Invalid folder segments or operations return 400 INVALID_REQUEST or 422 VALIDATION_ERROR.
- GET /local/library/search?q=...&subject_id=... uses a required query and optional course filter, returns {hits: [{subject_id,material_id,filename,preview_page_no,snippet}]}, plus total (number of matches before pagination). Optional offset >= 0 and limit 1..80 (default 80). Default one per resource. pages=true gives one per matching page, falling back to a single metadata hit for files without body matches. No cloud requests.

#### Local reader (P2)

All endpoints below use the same local token and Origin checks. reader is the desktop profile ID for partitioning preferences on the user's machine, not an authentication credential. Only active materials can be addressed. Hidden/missing resources return 404 NOT_FOUND. Stale revisions or out-of-bounds anchors return 400 INVALID_REQUEST. Payload validation uses 422 VALIDATION_ERROR.

- GET /local/subjects/{id}/reading?reader=... returns {states:[{material_id, revision_id, page, zoom, bookmarks, updated}]} newest first. Page numbers are 1-based. PUT /local/materials/{id}/reading accepts {reader,revision_id,page?,zoom?,bookmarks?}, merging supplied fields and returning {saved:true}. POST materials with multipart local_only=true accepts PDF and Markdown only, skips model classification, OCR, embeddings and automatic question splitting. Authenticated cached profiles may edit local notes, links, annotations, bookmarks, folders and trash offline. Remote inference and external sharing remain disabled.
- GET /local/subjects/{id}/conversations?reader=...&source=... returns {version,sessions}. PUT accepts {reader,source,version,sessions}, returns {version}. Version starts at zero. Stale writes return 409 INVALID_REQUEST. Rows are Fernet encrypted, scoped by profile/course/source and included in SQLite snapshots. Reader labels partition a shared local library and are not authentication credentials. No screenshot payloads are persisted.
- GET /local/materials/{id}/annotations?reader=...&revision_id=... returns {annotations:[{id,page,rotation,rects,quote,before,after,note}]}. POST /local/materials/{id}/annotations takes the same fields except id, plus reader and revision_id. Returns the created object. DELETE /local/materials/{id}/annotations/{annotation_id}?reader=...&revision_id=... returns {deleted:true}. Rects use normalized [left,top,width,height] at the recorded clockwise display rotation relative to the native preview. Empty quote means a manual area. No source files are edited.

#### Course Markdown notes (P3)

- GET /local/subjects/{id}/notes returns {notes:[{material_id,revision_id,editable,links:[{offset,label,target,anchor,context}],headings:string[]}]}. Metadata only. Read Markdown via the controlled preview endpoint. Links reference stable IDs within the same course. Unresolved targets are null, deleted target IDs stay unbound.
- POST /local/subjects/{id}/notes creates an editable Markdown material. PUT /local/subjects/{id}/notes/{mid} updates only an app-created note. Payload {title,body,links,headings,expected_revision?}. Body at most 2 million characters. Updates require the previous revision. Returns the new MaterialItem. 409 NOTE_CONFLICT means stale content or external modification. 400 INVALID_REQUEST covers invalid names or foreign bindings. 404 NOT_FOUND covers inaccessible resources. No model calls.
- PUT /local/subjects/{id}/notes/{mid}/index receives {expected_revision,links,headings} for imported or editable Markdown. Only the derived index changes. Returns {saved:true}. Link offsets use UTF-16 code units from the start of the Markdown source.

### 5.4 AI Tutor Chat & Mode B Prompt Pack

P4 additions (compatible with synchronous calls)

- GET and PUT /local/settings/llm return source_id (provider, endpoint and model fingerprint), accepts_image and effective supports_web_search. Changing provider or endpoint does not reuse the old credential. Send one PNG/JPEG up to 5 MiB and 16 megapixels when accepts_image is true. DeepSeek image turns explicitly require model=deepseek-flash on /chat/stream with the configured source_id. Text turns retain the configured model. Synchronous DeepSeek image calls require Flash configured. Other attachments fail with 400 INVALID_REQUEST. local_only=true on prompt-pack skips query embedding.

- History is isolated by account, subject, session, AI source and material revisions. Changing page, display title or text selection within the same scope retains conversation. Explicit follow-up uses the original scope and history ending at the selected answer. Prior answers do not count as retrieval evidence.
- chat and prompt-pack accept optional materials (up to 50 entries with material_id and revision_id), page (one material), selection (up to 4000 characters on that page), and history (up to 6 prior question/answer pairs). Omit materials for course or chapter scope. Empty, foreign, trashed and stale selections fail with 400 INVALID_REQUEST. Both return retrieval (vector or lexical), scoped sources with optional revision_id, and keep UI snippets separate from model evidence.
- chat accepts allow_web, default false. web_status distinguishes unsupported, declined, unavailable (network unreachable), failed, empty and verified. Only a configured search adapter returning valid evidence can verify. Legacy badge web_search_unavailable covers all unsuccessful concept checks. Legacy synchronous clients retain the warning prefix. Production uses the Chinese Wikipedia Action API with question-derived keywords only. No course title, selected text, images, previous messages or provider credentials are passed separately. A setting alone cannot authorize a search.
- POST /local/subjects/{id}/chat/stream uses the same authenticated request plus request_id, session_id, provider, model and source_id. NDJSON records contain request_id, session_id and type. Sequence start, retrieval, delta (text, zero or more), result (data matching chat), done. Terminal error carries error_code and message. Disconnect cancels consumption. No implicit retry. Session records are managed by the local renderer per reader, course and provider. No image persistence.


- `POST /local/subjects/{id}/chat`
  - Request:
    ```json
    {
      "mode": "concept",
      "query": "快速排序的平均时间复杂度是多少？",
      "image_base64": null,
      "chapter_id": null
    }
    ```
  - `mode` enum: `"concept"` | `"solve_problem"`
  - `200 OK`: Structured Chat Citation Schema (§3.1).

- `POST /local/subjects/{id}/prompt-pack` (Mode B — available WITHOUT user LLM API key)
  - Request:
    ```json
    {
      "mode": "concept",
      "query": "快速排序的平均时间复杂度是多少？",
      "chapter_id": null
    }
    ```
  - `200 OK`:
    ```json
    {
      "prompt_text": "你是一名中国大学课程《数据结构》的本校助教...\n[S1] 第05章_内部排序.pptx (第14页): ...\n问题: 快速排序的平均时间复杂度是多少？",
      "sources": [
        {
          "ref_id": "S1",
          "material_id": "mat_01J...",
          "filename": "第05章_内部排序.pptx",
          "preview_page_no": 14,
          "chunk_id": "chk_01J...",
          "snippet": "快速排序基于分治思想..."
        }
      ]
    }
    ```

#### P5B official local client

- POST /local/subjects/{id}/client-context accepts the prompt-pack body and always disables external vectors and inference. Returns the chat result fields plus prompt (string or null). A concept score below 0.45 returns web_search_unavailable and null, so no data is submitted. This client cannot verify web results. Text-only solve_problem uses local evidence or constrained derivation.
- The Electron studyBridge operations client-status, client-ready, client-login, client-logout, client-inventory, client-test, client-ask and client-stop accept no executable, credentials or command-line overrides. client-ask takes {id,subject,context}, obtains evidence from the local endpoint, and returns a ChatResponse. client-stop cancels the matching id. Never retry or forward to another provider. client-inventory returns desktop, command, stale or missing using installation metadata only. client-logout targets the isolated Codex profile. New versions require an explicit single-turn test. Verified status belongs to the current desktop session, separate from the CLI-managed sign-in.

#### P5A local read grants

POST /local/external/read requires X-Local-Token. Electron supplies subject_id, versions (1–30 material IDs mapped to revision IDs), optional position {material_id,revision_id,page}, tool and arguments. Only Electron can forward a paired pipe request. The external stdio process receives a non-secret connection ID, no token. Read only, no embedding, file paths, questions, writes or inference. Invalid grant or location returns 403 MCP_SCOPE_DENIED. Unknown tools return 422. No endpoint registers a grant via HTTP.

- list_subjects, list_materials return authorized metadata. search_materials accepts query and optional material_id/subject_id and returns up to eight text fragments.
- read_page and read_section require material_id and revision_id plus page or heading respectively, returning up to 4000 characters. get_current_page takes no arguments and needs a separately granted active position. list_backlinks requires material_id and revision_id, returning at most eight snippets with both endpoints authorized.
- The renderer invokes studyBridge for owner, position, status, create, copy, approve, pause and revoke. Per-connection confirmation expires after 15 minutes or 100 reads. Account change, sign-out, screen lock, suspend, render process exit and app exit clear the in-memory grants.

### 5.5 Anti-Spoiler Quiz & Offline Review Loop

- `GET /local/subjects/{id}/questions?chapter_id=...&wrong_only=false&reveal_cached=false`
  - Default (`reveal_cached=false`): `reference_answer_md` and `last_feedback_md` MUST be omitted/`null` to prevent spoilers.
  - When `reveal_cached=true` (used when student clicks "离线查看已缓存解析" on a single item): returns cached `reference_answer_md` and `last_feedback_md`.
  - `200 OK`:
    ```json
    {
      "questions": [
        {
          "question_id": "q_01J...",
          "subject_id": "sub_01J...",
          "chapter_id": "ch_01J...",
          "question_type": "choice",
          "stem_md": "下列排序算法中，平均时间复杂度为 $O(n \\log n)$ 且不稳定的是（ ）\nA. 归并排序  B. 快速排序  C. 堆排序  D. 插入排序",
          "options": ["A", "B", "C", "D"],
          "figure_urls": ["/local/files/figure/q_01J.../0"],
          "knowledge_tags": ["数据结构", "第5章 内部排序"],
          "answer_source": "uploaded",
          "has_cached_answer": true,
          "reference_answer_md": null,
          "last_feedback_md": null,
          "mastery_level": "unattempted"
        }
      ]
    }
    ```
  - `question_type` enum: `"choice"` | `"multi_choice"` | `"fill_blank"` | `"subjective"`
  - `mastery_level` enum: `"unattempted"` | `"wrong"` | `"partial"` | `"mastered"`

- `POST /local/questions/{qid}/explain`
  - Returns uploaded/cached answer first if present (`answer_source: "uploaded"`); otherwise calls configured LLM reasoning model with local course chunks + cropped figures, caches `reference_answer_md` and `knowledge_tags` to SQLite, and returns `answer_source: "ai_generated"`.
  - `200 OK`:
    ```json
    {
      "question_id": "q_01J...",
      "reference_answer_md": "正确答案：B...",
      "answer_source": "ai_generated",
      "knowledge_tags": ["数据结构", "内部排序"],
      "sources": []
    }
    ```

- `PATCH /local/questions/{qid}/mastery`
  - Request: `{ "mastery_level": "mastered" }`
  - `200 OK`: Updated question row.

- `DELETE /local/questions/{qid}`
  - Deletes a question and unreferenced cropped figures.
  - `200 OK`: `{ "deleted": true, "question_id": "q_01J..." }`

### 5.6 Local Bilibili Free Video Hub (Zero Cloud Server Impact)

- `GET /local/subjects/{id}/videos/overview`
  - Returns curated UP主 list and 3 sections (`full_course`, `exam_sprint`, `micro_topics`) combining curated subject knowledge points with local chapter titles & question tags.
- `POST /local/subjects/{id}/videos/search`
  - Request: `{ "section": "full_course|exam_sprint|micro_topic", "topic": "无穷小量的比较", "query": null, "refresh": false }`
  - Executes **Plan B** (local HTTP fetch to Bilibili public search API, filters paid `/cheese/` items, optional `deepseek-flash` reranking of real candidates only, 7-day SQLite cache) and automatically degrades to **Plan A** (`mode: "plan_a_fallback"` with click-ordered Bilibili search URLs) upon HTTP 412/403/429 or network block.

- `POST /local/questions/{qid}/submit`
  - Request:
    ```json
    {
      "user_answer": "B",
      "answer_image_base64": null,
      "offline_local_grade": false
    }
    ```
  - `200 OK`:
    ```json
    {
      "question_id": "q_01J...",
      "is_correct": true,
      "score_pct": 100,
      "mastery_level": "mastered",
      "feedback_md": "回答正确，快速排序不稳定，平均时间复杂度为 $O(n \\log n)$。",
      "reference_answer_md": "正确答案：B。归并排序和插入排序稳定；快速排序和堆排序不稳定。",
      "sources": []
    }
    ```

### Annotation editing
POST annotation accepts optional color (amber by default, mint, rose, sky). PATCH /local/materials/{material_id}/annotations/{annotation_id} accepts reader, revision_id and optional note/color. Returns the updated annotation. Quote, geometry and page are immutable. Existing uncolored marks render amber.

### Library overview (schema v6)
GET /local/library/overview?reader=... returns items with subject_id, material_id, revision_id, filename, display_name, category, chapter_id, folder, page_count, tags, favorite/trashed (0 or 1), preview_page_no, updated, marks (count), shelves. Includes hidden trash for recovery. PATCH /local/library/organize accepts reader, material_ids (1..500), action (shelf/tag/favorite/restore), optional value and remove. Returns updated count. Atomic across courses. Shelves, reading position and marks are reader-specific. Tags, favorites and trash follow the shared local library.

### Manual folder review
GET /local/subjects/{subject_id}/sources lists sources with material_id, revision_id, relative source and fingerprint for active folder imports. Electron library:scan choose returns opaque IDs, SHA-256 and relative paths only. read accepts one scan ID and checks its digest again. No persistent disk access grants. Re-select the original directory each time. Missing sources never delete library data. A scan covers at most 10,000 directory entries. A restored archive is detached from any conflicting active source in the same subject.

### Local graph (schema v7)
GET /local/library/relations?reader=... returns edges with source,target,manual (1 for explicit per-reader undirected relationships, 0 for existing local note references). PUT accepts reader,source,target,remove=false and returns saved. Only active library resources participate. No automatic expansion of tutor, MCP or note permissions.

### Local study assistance
POST /local/materials/{material_id}/local-ocr accepts revision_id and page. Reads the stored preview via Windows OCR and returns text and added (new local chunks). Does not modify the original or call a remote service. GET /local/materials/{material_id}/suggestions returns category, tags and related [{material_id, common}]. Suggestions use local heuristics and jieba TF-IDF. Applying suggestions uses existing write endpoints. These routes are not MCP tools.

### Local exam schedules (schema v8)

All routes use `verify_local_request` (local token and origin rules), without cloud credentials or an LLM key.
`reader` is the desktop user ID (1–160 characters), a local partition key, not a separate authentication mechanism.
The optional nullable `end_at` uses the same local-minute format and must be later than `exam_at`. Schema v9 keeps unknown ends null; it never assumes a two-hour duration.

An exam input contains `title` (trimmed, 1–160), `exam_at` (valid local wall time, `YYYY-MM-DDTHH:mm`, no offset),
optional `subject_id` (existing course or null), `location` (default empty, up to 240) and `note` (default empty, up to 500).
Stored rows also include `exam_id`, `reader`, `created_at` and `updated_at`. Deleting a subject clears its association.

| Method and path | Input | Result |
| --- | --- | --- |
| GET /local/exams?reader=… | — | `{exams: Row[]}` ordered by exam_at then title |
| POST /local/exams | Exam input plus reader | Row |
| POST /local/exams/screenshot | Raw PNG/JPEG body, up to 10 MiB, 16 MP and 8192 px per side | `{text: string}` with tab-separated cells in visual row order. Local Windows OCR only. No schedule or image is saved. |
| POST /local/exams/batch | `{reader, exams: ExamInput[]}` (1–500) | `{added, skipped}`, atomic, skips duplicate (reader, title, exam_at) |
| PUT /local/exams/{exam_id} | Full exam input plus reader | Row |
| DELETE /local/exams/{exam_id}?reader=… | — | `{deleted: true}` |

Screenshot input exceeding limits returns 413 FILE_TOO_LARGE. Invalid images or unavailable OCR return 400 INVALID_REQUEST. Empty recognition returns empty text for manual correction.

Missing or out-of-scope IDs return 404 NOT_FOUND. Unknown courses and single-write duplicates return
400 INVALID_REQUEST. Invalid fields return 422. Migration v8 uses the existing pre-upgrade snapshot.

Electron IPC `exam:portal` accepts only the main window's main frame. Operations are `open` (HTTP(S) URL),
`extract` (current page, including frames, up to 500 candidates), and `close`. Only candidate fields
`title, date, time, location, seat, name, note` are returned. The temporary session has no application preload.
Only extraction with a valid title and local start time closes the window. Empty results keep the temporary session for retry until the user closes the window or import dialog, signs out, or quits. Local imports and portal extraction require preview confirmation before writing.
No schedules are included in cloud, AI, quiz or MCP payloads.
