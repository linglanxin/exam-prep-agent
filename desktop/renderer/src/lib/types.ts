export interface ApiErrorPayload {
  error_code: string;
  message: string;
  detail?: unknown;
}

export interface UserInfo {
  user_id: string;
  email: string;
  role: "admin" | "student";
}

export interface DesktopSession {
  accessToken: string;
  expiresAt: string;
  cachedAt?: number;
  user: UserInfo;
}

export interface RuntimeConfig {
  localApiToken: string;
  localAgentUrl: string;
  cloudHelperUrl: string;
  pdfjsAssetBaseUrl?: string;
}

export interface RegisterConfig {
  require_invite_code: boolean;
  has_admin: boolean;
}

export interface SystemStatus {
  require_invite_code: boolean;
  libreoffice_available: boolean;
  disk_free_bytes: number;
  total_users: number;
  embedding_model: string;
}

export type LLMProvider = "deepseek" | "openai" | "anthropic" | "gemini" | "custom_openai";

export interface LLMSettings {
  source_id?:string;
  accepts_image?:boolean;
  has_api_key: boolean;
  provider: LLMProvider;
  base_url: string;
  fast_model: string;
  reasoning_model: string;
  supports_web_search: boolean;
  api_key_masked: string | null;
}

export interface ChapterItem {
  chapter_id: string;
  title: string;
  order_no: number;
  parent_id: string | null;
}

export interface SubjectItem {
  semester?: string;
  subject_id: string;
  name: string;
  book_title: string | null;
  isbn: string | null;
  chapter_count?: number;
  material_count?: number;
  question_count?: number;
  chapters?: ChapterItem[];
  needs_toc_fallback?: boolean;
  created_at?: string;
}

export type MaterialCategory = "textbook" | "slides" | "exam_paper" | "examples" | "syllabus" | "notes";

export interface LibraryHit {
  subject_id: string;
  material_id: string;
  filename: string;
  preview_page_no: number;
  snippet: string;
}

export type LibraryChanges = Partial<Pick<MaterialItem, "folder" | "display_name" | "tags" | "favorite" | "trashed">>;

export interface MaterialItem {
  revision_id?: string;
  display_name?: string | null;
  folder?: string;
  favorite?: boolean;
  trashed?: boolean;
  tags?: string[];
  material_id: string;
  subject_id: string;
  chapter_id: string | null;
  filename: string;
  category: MaterialCategory;
  raw_rel_path?: string;
  preview_rel_path: string;
  page_count: number;
  status: string;
  preview_error?: string | null;
  created_at: string;
}

export interface LocalTaskStatus {
  task_id: string;
  status: "pending" | "running" | "done" | "failed";
  progress_pct: number;
  stage: string;
  material_ids?: string[];
  error?: ApiErrorPayload | null;
}

export interface CitationSource {
  revision_id?: string;
  ref_id: string;
  material_id: string;
  filename: string;
  preview_page_no: number;
  chunk_id: string;
  snippet: string;
}

export interface WebSource {
  title: string;
  url: string;
  snippet: string;
}

export type ChatBadge =
  | "local_slides"
  | "web_verified_supplement"
  | "web_search"
  | "model_derived"
  | "web_search_unavailable";

export interface ChatResponse {
  retrieval?: "lexical"|"vector";
  web_status?: string;
  answer_md: string;
  badge: ChatBadge;
  top_score: number;
  warning_banner: string | null;
  sources: CitationSource[];
  web_sources: WebSource[];
}

export interface PromptPackResponse {
  prompt_text: string;
  sources: CitationSource[];
}

export interface QuizQuestion {
  question_id: string;
  subject_id: string;
  chapter_id: string | null;
  question_type: "choice" | "multi_choice" | "fill_blank" | "subjective";
  stem_md: string;
  options: string[];
  figure_urls: string[];
  knowledge_tags?: string[];
  answer_source?: "uploaded" | "ai_generated" | null;
  has_cached_answer: boolean;
  sources?: CitationSource[];
  reference_answer_md: string | null;
  last_feedback_md: string | null;
  mastery_level: "unattempted" | "wrong" | "partial" | "mastered";
}

export interface QuizExplainResponse {
  question_id: string;
  reference_answer_md: string;
  answer_source: "uploaded" | "ai_generated";
  knowledge_tags: string[];
  sources: CitationSource[];
}

export interface QuizSubmitResponse {
  question_id: string;
  is_correct: boolean;
  score_pct: number;
  mastery_level: "unattempted" | "wrong" | "partial" | "mastered";
  feedback_md: string;
  reference_answer_md: string;
  sources: CitationSource[];
}

export type VideoSectionType = "full_course" | "exam_sprint" | "micro_topic";

export interface BilibiliUPRecommendation {
  name: string;
  style: string;
  badge: string;
}

export interface BilibiliPresetItem {
  label: string;
  query: string;
  preferred_up: string;
  search_url: string;
}

export interface BilibiliMicroTopicItem {
  topic: string;
  source: "question" | "chapter" | "builtin";
  search_url: string;
}

export interface BilibiliOverviewResponse {
  subject_id: string;
  subject_name: string;
  matched_profile_key: string;
  matched_profile_name: string;
  recommended_ups: BilibiliUPRecommendation[];
  sections: {
    full_course: { title: string; description: string; presets: BilibiliPresetItem[] };
    exam_sprint: { title: string; description: string; presets: BilibiliPresetItem[] };
    micro_topics: { title: string; description: string; topics: BilibiliMicroTopicItem[] };
  };
}

export interface BilibiliVideoItem {
  bvid: string;
  title: string;
  url: string;
  author: string;
  duration: string;
  play: number;
  description: string;
  is_free: boolean;
  is_search_link: boolean;
  reason: string;
}

export interface BilibiliSearchResponse {
  subject_id: string;
  section: VideoSectionType;
  topic: string;
  query: string;
  mode: "plan_b_live" | "plan_a_fallback";
  cached: boolean;
  search_url: string;
  fallback_reason: string | null;
  videos: BilibiliVideoItem[];
}

declare global {
  interface Window {
    desktopBridge?: {
      examPortal?: (op:"open"|"extract"|"close",url?:string)=>Promise<import("../../../electron/examTable").ExamFields[]|undefined>;
      finals?: (op:"load"|"preview"|"refresh"|"apply"|"open"|"read",reader:string,value?:string)=>Promise<unknown>;
      scanFolder?: (op:"read"|"choose",id?:string)=>Promise<unknown>;
      studyBridge?: (op:string,value?:unknown)=>Promise<unknown>;
      getRuntimeConfig: () => Promise<RuntimeConfig>;
      saveSession: (session: DesktopSession) => Promise<{ ok: boolean }>;
      loadCachedSession: () => Promise<DesktopSession | null>;
      clearSession: () => Promise<{ ok: boolean }>;
      openMaterialRawFile?: (rawRelPath: string) => Promise<{ ok: boolean; error?: string }>;
      openExternalUrl?: (url: string) => Promise<{ ok: boolean; error?: string }>;
    };
  }
}

export type ShelfItem=Pick<MaterialItem,"subject_id"|"material_id"|"filename"|"category"|"chapter_id"|"display_name"|"folder"|"page_count"|"revision_id"> & {
  marks:number; updated:number; favorite:number; trashed:number; preview_page_no:number; shelves:string[]; tags:string[];
};
