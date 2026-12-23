import type {
  ApiErrorPayload,
  BilibiliOverviewResponse,
  BilibiliSearchResponse,
  ChapterItem,
  ChatResponse,
  DesktopSession,
  LLMSettings,
  LocalTaskStatus,
  LibraryChanges,
  LibraryHit,
  MaterialCategory,
  MaterialItem,
  PromptPackResponse,
  QuizExplainResponse,
  QuizQuestion,
  QuizSubmitResponse,
  RegisterConfig,
  RuntimeConfig,
  SubjectItem,
  SystemStatus,
  VideoSectionType,
} from "./types";

const SESSION_STORAGE_KEY = "exam_prep_cached_session_v1";
const OFFLINE_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export class ApiClientError extends Error {
  status: number;
  errorCode: string;
  detail?: unknown;

  constructor(status: number, payload: ApiErrorPayload) {
    super(payload.message || payload.error_code);
    this.status = status;
    this.errorCode = payload.error_code || "INTERNAL_ERROR";
    this.detail = payload.detail;
  }
}

let cachedRuntime: RuntimeConfig | null = null;
let currentAccessToken = "";

export function setAccessToken(token: string): void {
  currentAccessToken = token;
}

export async function getRuntimeConfig(): Promise<RuntimeConfig> {
  if (cachedRuntime) {
    return cachedRuntime;
  }
  if (window.desktopBridge) {
    cachedRuntime = await window.desktopBridge.getRuntimeConfig();
    return cachedRuntime;
  }
  cachedRuntime = {
    localApiToken: import.meta.env.VITE_LOCAL_API_TOKEN || "dev-local-token",
    localAgentUrl: (import.meta.env.VITE_LOCAL_AGENT_URL || "http://127.0.0.1:18765").replace(/\/+$/, ""),
    cloudHelperUrl: (import.meta.env.VITE_CLOUD_HELPER_URL || "http://127.0.0.1:18090").replace(/\/+$/, ""),
  };
  return cachedRuntime;
}

export function resetRuntimeConfigForTests(): void {
  cachedRuntime = null;
  currentAccessToken = "";
}

export async function saveSessionCache(session: DesktopSession): Promise<void> {
  const stamped: DesktopSession = { ...session, cachedAt: Date.now() };
  if (window.desktopBridge) {
    await window.desktopBridge.saveSession(stamped);
  }
  try {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(stamped));
  } catch {
    // ignore storage quota error
  }
}

export async function loadSessionCache(): Promise<DesktopSession | null> {
  if (window.desktopBridge) {
    const bridged = await window.desktopBridge.loadCachedSession();
    if (bridged) {
      return bridged;
    }
  }
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DesktopSession;
    if (!parsed.accessToken || !parsed.cachedAt) return null;
    if (Date.now() - parsed.cachedAt > OFFLINE_CACHE_MAX_AGE_MS) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function clearSessionCache(): Promise<void> {
  currentAccessToken = "";
  if (window.desktopBridge) {
    await window.desktopBridge.clearSession();
  }
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // ignore
  }
}

async function parseJsonOrThrow<T>(resp: Response): Promise<T> {
  const text = await resp.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error_code: "INTERNAL_ERROR", message: text };
    }
  }
  if (!resp.ok) {
    const payload = (parsed as ApiErrorPayload) || {
      error_code: "INTERNAL_ERROR",
      message: `请求失败 (${resp.status})`,
    };
    throw new ApiClientError(resp.status, payload);
  }
  return parsed as T;
}

async function cloudRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const cfg = await getRuntimeConfig();
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (currentAccessToken && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${currentAccessToken}`);
  }
  const resp = await fetch(`${cfg.cloudHelperUrl}${path}`, { ...init, headers });
  return parseJsonOrThrow<T>(resp);
}

async function localResponse(path: string, init: RequestInit = {}) {
  const cfg = await getRuntimeConfig();
  const headers = new Headers(init.headers);
  headers.set("X-Local-Token", cfg.localApiToken);
  if (currentAccessToken && !headers.has("X-Cloud-Token")) {
    headers.set("X-Cloud-Token", currentAccessToken);
  }
  if (!(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(`${cfg.localAgentUrl}${path}`, { ...init, headers });
}

async function localRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  return parseJsonOrThrow<T>(await localResponse(path, init));
}

export async function fetchLocalBinary(path: string): Promise<ArrayBuffer> {
  const cfg = await getRuntimeConfig();
  const headers: Record<string, string> = { "X-Local-Token": cfg.localApiToken };
  if (currentAccessToken) {
    headers["X-Cloud-Token"] = currentAccessToken;
  }
  const resp = await fetch(`${cfg.localAgentUrl}${path}`, { headers });
  if (!resp.ok) {
    let payload: ApiErrorPayload = { error_code: "FILE_FETCH_FAILED", message: "读取本地受控文件失败" };
    try {
      const text = await resp.text();
      if (text) {
        const parsed = JSON.parse(text) as Partial<ApiErrorPayload>;
        if (parsed && typeof parsed === "object" && (parsed.message || parsed.error_code)) {
          payload = {
            error_code: parsed.error_code || "FILE_FETCH_FAILED",
            message: parsed.message || "读取本地受控文件失败",
            detail: parsed.detail,
          };
        }
      }
    } catch {
      // keep default payload
    }
    throw new ApiClientError(resp.status, payload);
  }
  return resp.arrayBuffer();
}

export async function fetchLocalBlobUrl(path: string, mimeType: string): Promise<string> {
  const buf = await fetchLocalBinary(path);
  return URL.createObjectURL(new Blob([buf], { type: mimeType }));
}

export const api = {
  // --- Cloud Helper ---
  async checkCloudOnline(): Promise<boolean> {
    try {
      const cfg = await getRuntimeConfig();
      const resp = await fetch(`${cfg.cloudHelperUrl}/health`, { method: "GET" });
      if (!resp.ok) return false;
      const body = (await resp.json()) as { status?: string };
      return body.status === "ok";
    } catch {
      return false;
    }
  },
  getRegisterConfig: () => cloudRequest<RegisterConfig>("/api/auth/register-config"),
  register: (payload: {
    email: string;
    password: string;
    invite_code?: string;
    bootstrap_token?: string;
  }) =>
    cloudRequest<{ user_id: string; email: string; role: "admin" | "student" }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  login: (email: string, password: string) =>
    cloudRequest<{
      access_token: string;
      token_type: string;
      expires_at: string;
      user: { user_id: string; email: string; role: "admin" | "student" };
    }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  getAdminInviteSetting: () => cloudRequest<{ require_invite_code: boolean }>("/api/admin/settings/invite"),
  updateAdminInviteSetting: (require_invite_code: boolean) =>
    cloudRequest<{ require_invite_code: boolean }>("/api/admin/settings/invite", {
      method: "PUT",
      body: JSON.stringify({ require_invite_code }),
    }),
  batchCreateInvites: (count: number, prefix?: string) =>
    cloudRequest<{ codes: string[] }>("/api/admin/invites/batch", {
      method: "POST",
      body: JSON.stringify({ count, prefix }),
    }),
  revokeInvite: (code: string) =>
    cloudRequest<{ deleted: boolean; code: string }>(`/api/admin/invites/${encodeURIComponent(code)}`, {
      method: "DELETE",
    }),
  resetUserPassword: (email: string, new_password: string) =>
    cloudRequest<{ email: string; reset: boolean }>(
      `/api/admin/users/${encodeURIComponent(email)}/reset-password`,
      {
        method: "POST",
        body: JSON.stringify({ new_password }),
      }
    ),
  getSystemStatus: () => cloudRequest<SystemStatus>("/api/admin/system-status"),

  // --- Local Agent ---
  getLLMSettings: () => localRequest<LLMSettings>("/local/settings/llm"),
  saveLLMSettings: (payload: {
    provider: string;
    api_key?: string;
    base_url?: string;
    fast_model?: string;
    reasoning_model?: string;
    supports_web_search?: boolean;
    test_connection?: boolean;
  }) =>
    localRequest<LLMSettings & { saved: boolean; connected: boolean }>("/local/settings/llm", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  recognizeExams: (image: File) => localRequest<{text: string}>("/local/exams/screenshot", {
    method: "POST", body: image, headers: { "Content-Type": image.type || "application/octet-stream" },
  }),
  exams: (reader:string)=>localRequest<{exams:import("./exams").Schedule[]}>("/local/exams?reader="+encodeURIComponent(reader)),
  saveExam: (reader:string,exam:import("./exams").Exam,id?:string)=>
    localRequest<import("./exams").Schedule>("/local/exams"+(id?"/"+encodeURIComponent(id):""),
      {method:id?"PUT":"POST",body:JSON.stringify({...exam,reader})}),
  importExams: (reader:string,exams:import("./exams").Exam[])=>
    localRequest<{added:number;skipped:number}>("/local/exams/batch",{method:"POST",body:JSON.stringify({reader,exams})}),
  deleteExam: (reader:string,id:string)=>localRequest<{deleted:true}>("/local/exams/"+encodeURIComponent(id)+"?reader="+encodeURIComponent(reader),{method:"DELETE"}),
  listSubjects: () => localRequest<{ subjects: SubjectItem[] }>("/local/subjects"),
  createSubject: (payload: {
    name: string;
    book_title?: string;
    isbn?: string;
    chapters?: { title: string; order_no?: number }[];
  }) =>
    localRequest<SubjectItem>("/local/subjects", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  createSubjectFromISBN: (isbn: string, subject_name?: string) =>
    localRequest<SubjectItem & { needs_toc_fallback: boolean; chapters: ChapterItem[] }>(
      "/local/subjects/from-isbn",
      {
        method: "POST",
        body: JSON.stringify({ isbn, subject_name }),
      }
    ),
  uploadChaptersFromPhoto: (subjectId: string, files: File[]) => {
    const form = new FormData();
    files.forEach((f) => form.append("images", f));
    return localRequest<{ subject_id: string; chapters: ChapterItem[] }>(
      `/local/subjects/${subjectId}/chapters/from-photo`,
      { method: "POST", body: form }
    );
  },
  listChapters: (subjectId: string) =>
    localRequest<{ subject_id: string; chapters: ChapterItem[] }>(
      `/local/subjects/${subjectId}/chapters`
    ),
  induceChapters: (subjectId: string) =>
    localRequest<{ subject_id: string; chapters: ChapterItem[] }>(
      `/local/subjects/${subjectId}/chapters/induce`,
      { method: "POST", body: JSON.stringify({}) }
    ),
  listMaterials: (subjectId: string) =>
    localRequest<{ materials: MaterialItem[] }>(`/local/subjects/${subjectId}/materials`),
  setSemester: (sid: string, semester: string) => localRequest<{ semester: string }>(
    `/local/subjects/${sid}/semester`, { method: "PATCH", body: JSON.stringify({ semester }) }),
  notes: (sid: string) => localRequest<{notes: import("./wiki").Index[]}>(`/local/subjects/${sid}/notes`),
  saveNote: (sid: string, mid: string, payload: object) =>
    localRequest<MaterialItem>(`/local/subjects/${sid}/notes${mid ? "/" + mid : ""}`,
      { method: mid ? "PUT" : "POST", body: JSON.stringify(payload) }),
  indexNote: (sid: string, mid: string, payload: object) =>
    localRequest(`/local/subjects/${sid}/notes/${mid}/index`, {method:"PUT", body: JSON.stringify(payload)}),
  readerStates: (sid: string, reader: string) =>
    localRequest<{states: import("./reading").StoredReading[]}>(`/local/subjects/${sid}/reading?reader=${encodeURIComponent(reader)}`),
  saveReading: (mid: string, data: object) => localRequest(`/local/materials/${mid}/reading`,
    { method: "PUT", body: JSON.stringify(data) }),
  annotations: (mid: string, params: string) =>
    localRequest<{annotations: import("./reading").Annotation[]}>(`/local/materials/${mid}/annotations?${params}`),
  annotate: (mid: string, data: object) =>
    localRequest<import("./reading").Annotation>(`/local/materials/${mid}/annotations`, {method:"POST", body: JSON.stringify(data)}),
  editAnnotation: (mid:string,id:string,data:object) =>
    localRequest<import("./reading").Annotation>(`/local/materials/${mid}/annotations/${id}`,{method:"PATCH",body:JSON.stringify(data)}),
  removeAnnotation: (mid: string, id: string, params: string) =>
    localRequest(`/local/materials/${mid}/annotations/${id}?${params}`, {method:"DELETE"}),
  conversations: (sid:string,reader:string,source:string) =>
    localRequest<{version:number;sessions:unknown[]}>(`/local/subjects/${sid}/conversations?${new URLSearchParams({reader,source})}`),
  saveConversations: (sid:string,reader:string,source:string,version:number,sessions:unknown[]) =>
    localRequest<{version:number}>(`/local/subjects/${sid}/conversations`,{
      method:"PUT",body:JSON.stringify({reader,source,version,sessions})
    }),
  scanPage:(id:string,revision_id:string,page:number)=>localRequest<{text:string;added:number}>(
    `/local/materials/${id}/local-ocr`,{method:"POST",body:JSON.stringify({revision_id,page})}),
  suggestions:(id:string)=>localRequest<{category:MaterialCategory;tags:string[];related:{material_id:string;common:string[]}[]}>(
    `/local/materials/${id}/suggestions`),
  relations:(reader:string)=>localRequest<{edges:{source:string;target:string;manual:number}[]}>(`/local/library/relations?reader=${encodeURIComponent(reader)}`),
  relate:(reader:string,source:string,target:string,remove=false)=>localRequest("/local/library/relations",{
    method:"PUT",body:JSON.stringify({reader,source,target,remove})}),
  folderSources:(sid:string)=>localRequest<{sources:import("./materialFiles").FolderSource[]}>(`/local/subjects/${sid}/sources`),
  overview:(reader:string)=>localRequest<{items:import("./types").ShelfItem[]}>(`/local/library/overview?reader=${encodeURIComponent(reader)}`),
  organize:(reader:string,material_ids:string[],action:"shelf"|"tag"|"favorite"|"restore",value="",remove=false)=>
    localRequest<{updated:number}>("/local/library/organize",{method:"PATCH",body:JSON.stringify({reader,material_ids,action,value,remove})}),
  searchLibrary: (query: string, subjectId?: string, offset = 0, pages = false) => {
    const params = new URLSearchParams({ q: query, offset: String(offset), pages: String(pages) });
    if (subjectId) params.set("subject_id", subjectId);
    return localRequest<{ hits: LibraryHit[]; total: number }>(`/local/library/search?${params}`);
  },
  listTrash: (subjectId: string) =>
    localRequest<{ materials: MaterialItem[] }>(`/local/subjects/${subjectId}/materials?trashed=true`),
  changeLibrary: (subjectId: string, ids: string[], changes: LibraryChanges) =>
    localRequest<{ updated: number }>(`/local/subjects/${subjectId}/library`, {
      method: "PATCH", body: JSON.stringify({ material_ids: ids, ...changes }),
    }),
  uploadMaterial: (subjectId: string, file: File, chapterId?: string, category?: MaterialCategory, relativePath?: string, copy = false, replace?: { id: string; revision: string }, localOnly = false) => {
    const form = new FormData();
    form.append("file", file);
    if (chapterId) form.append("chapter_id", chapterId);
    form.append("import_mode", replace ? "revision" : copy ? "copy" : "review");
    if (replace) {
      form.append("replace_id", replace.id);
      form.append("expected_revision", replace.revision);
    }
    if (localOnly) form.append("local_only","true");
    if (relativePath) form.append("relative_path", relativePath);
    if (category) form.append("category", category);
    return localRequest<LocalTaskStatus>(`/local/subjects/${subjectId}/materials`, {
      method: "POST",
      body: form,
    });
  },
  importMaterialFromUrl: (subjectId: string, url: string, chapter_id?: string) =>
    localRequest<LocalTaskStatus>(`/local/subjects/${subjectId}/materials/from-url`, {
      method: "POST",
      body: JSON.stringify({ url, chapter_id }),
    }),
  getTaskStatus: (taskId: string) => localRequest<LocalTaskStatus>(`/local/tasks/${taskId}`),
  updateMaterial: (materialId: string, payload: { category?: MaterialCategory; chapter_id?: string | null }) =>
    localRequest<MaterialItem>(`/local/materials/${materialId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteMaterial: (materialId: string) =>
    localRequest<{
      deleted: boolean;
      material_id: string;
      deleted_chunks: number;
      deleted_questions: number;
      deleted_files: number;
    }>(`/local/materials/${materialId}`, {
      method: "DELETE",
    }),
  regenerateMaterialPreview: (materialId: string) =>
    localRequest<MaterialItem>(`/local/materials/${materialId}/regenerate-preview`, {
      method: "POST",
    }),
  chat: (
    subjectId: string,
    payload: {
      mode: "concept" | "solve_problem";
      query: string;
      image_base64?: string | null;
      chapter_id?: string | null;
    }
  ) =>
    localRequest<ChatResponse>(`/local/subjects/${subjectId}/chat`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  promptPack: (subjectId: string, payload: { mode: "concept" | "solve_problem"; query: string }) =>
    localRequest<PromptPackResponse>(`/local/subjects/${subjectId}/prompt-pack`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listQuestions: (
    subjectId: string,
    params: { chapter_id?: string; wrong_only?: boolean; reveal_cached?: boolean } = {}
  ) => {
    const qs = new URLSearchParams();
    if (params.chapter_id) qs.set("chapter_id", params.chapter_id);
    if (params.wrong_only) qs.set("wrong_only", "true");
    if (params.reveal_cached) qs.set("reveal_cached", "true");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return localRequest<{ questions: QuizQuestion[] }>(`/local/subjects/${subjectId}/questions${suffix}`);
  },
  submitQuestion: (
    questionId: string,
    payload: { user_answer: string; answer_image_base64?: string | null; offline_local_grade?: boolean }
  ) =>
    localRequest<QuizSubmitResponse>(`/local/questions/${questionId}/submit`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  explainQuestion: (questionId: string) =>
    localRequest<QuizExplainResponse>(`/local/questions/${questionId}/explain`, {
      method: "POST",
    }),
  updateQuestionMastery: (questionId: string, mastery_level: QuizQuestion["mastery_level"]) =>
    localRequest<QuizQuestion>(`/local/questions/${questionId}/mastery`, {
      method: "PATCH",
      body: JSON.stringify({ mastery_level }),
    }),
  deleteQuestion: (questionId: string) =>
    localRequest<{ deleted: boolean; question_id: string }>(`/local/questions/${questionId}`, {
      method: "DELETE",
    }),
  getVideoOverview: (subjectId: string) =>
    localRequest<BilibiliOverviewResponse>(`/local/subjects/${subjectId}/videos/overview`),
  searchVideos: (
    subjectId: string,
    payload: { section: VideoSectionType; topic?: string; query?: string; refresh?: boolean }
  ) =>
    localRequest<BilibiliSearchResponse>(`/local/subjects/${subjectId}/videos/search`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};

export async function openExternalUrl(url: string): Promise<void> {
  if (window.desktopBridge?.openExternalUrl) {
    const res = await window.desktopBridge.openExternalUrl(url);
    if (res?.ok) return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export async function streamChat(subject: string, payload: {request_id:string;session_id:string},
  signal: AbortSignal, onDelta:(text:string)=>void): Promise<ChatResponse> {
  const response = await localResponse(`/local/subjects/${subject}/chat/stream`, {
    method:"POST", body:JSON.stringify(payload), signal
  });
  if (!response.ok) return parseJsonOrThrow<ChatResponse>(response);
  if (!response.body) throw new Error("回答流为空");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result:ChatResponse|undefined;
  try {
    while (!signal.aborted) {
      const {value,done}=await reader.read();
      buffer+=done ? decoder.decode() : decoder.decode(value,{stream:true});
      const lines=buffer.split("\n");
      buffer=done ? "" : lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        const event=JSON.parse(line);
        if (event.request_id!==payload.request_id || event.session_id!==payload.session_id)
          throw new Error("回答标识不匹配");
        if (event.type==="error") throw new Error(event.message || "模型返回错误，请重试");
        if (event.type==="delta" && !signal.aborted && typeof event.text==="string") onDelta(event.text);
        if (event.type==="result") result=event.data;
        if (event.type==="done") {
          if (!result || typeof result.answer_md !== "string" || !result.answer_md.trim())
            throw new Error("模型未返回正文，请重试或更换模型");
          return result;
        }
      }
      if (done) break;
    }
    throw new Error("回答中断");
  } finally {
    await reader.cancel().catch(()=>{});
  }
}
