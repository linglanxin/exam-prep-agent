import {
  BookOpen,
  Columns3,
  LayoutGrid,
  ListChecks,
  LogOut,
  PlayCircle,
  Settings2,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import { ExamClock, useCalendar } from "./components/ExamClock";
import { StudyMark } from "./components/StudyMark";
import { ApiKeyBanner } from "./components/ApiKeyBanner";
import { OfflineBanner } from "./components/OfflineBanner";
import { api, clearSessionCache, loadSessionCache, setAccessToken } from "./lib/api";
import type { DesktopSession, LLMSettings, SubjectItem } from "./lib/types";
import { Admin } from "./pages/Admin";
import { Login } from "./pages/Login";
import { Quiz } from "./pages/Quiz";
import { Settings } from "./pages/Settings";
import { Subjects } from "./pages/Subjects";
import { VideoHub, type VideoLaunchRequest } from "./pages/VideoHub";
import { Workspace } from "./pages/Workspace";

type NavPage = "subjects" | "workspace" | "quiz" | "videos" | "settings" | "admin";

export function App() {
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState<DesktopSession | null>(null);
  const calendar=useCalendar(session?.user.user_id);
  const [offlineMode, setOfflineMode] = useState(false);
  const [page, setPage] = useState<NavPage>("subjects");
  const [jump, setJump] = useState<{ material_id: string; preview_page_no: number; revision_id?: string }>();
  const [quizReturn,setQuizReturn] = useState<string | null>(null);
  const [activeSubject, setActiveSubject] = useState<SubjectItem | null>(null);
  const [llmSettings, setLlmSettings] = useState<LLMSettings | null>(null);
  const [videoLaunchRequest, setVideoLaunchRequest] = useState<VideoLaunchRequest | null>(null);
  const [apiBannerDismissed, setApiBannerDismissed] = useState(false);

  useEffect(()=>{
    if (page !== "workspace" && page !== "quiz") setQuizReturn(null);
  },[page]);

  async function refreshLLMSettings() {
    try {
      const s = await api.getLLMSettings();
      setLlmSettings(s);
    } catch {
      // ignore if local agent not yet reachable
    }
  }

  async function bootSession() {
    setBooting(true);
    try {
      const cached = await loadSessionCache();
      if (cached) {
        setAccessToken(cached.accessToken);
        const online = await api.checkCloudOnline();
        setSession(cached);
        setOfflineMode(!online);
        await refreshLLMSettings();
      }
    } finally {
      setBooting(false);
    }
  }

  useEffect(() => {
    void bootSession();
  }, []);

  useEffect(()=>{
    void window.desktopBridge?.studyBridge?.("owner", offlineMode?null:session?.user.user_id);
  },[session,offlineMode]);

  async function handleRetryOnline() {
    const online = await api.checkCloudOnline();
    setOfflineMode(!online);
  }

  async function handleLogout() {
    await clearSessionCache();
    setSession(null);
    setOfflineMode(false);
    setActiveSubject(null);
    setQuizReturn(null);
    setApiBannerDismissed(false);
    setPage("subjects");
  }

  if (booting) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-canvas text-ink-600">
        <StudyMark size={48} />
        <span className="font-serif text-sm text-ink-700">正在初始化本地工作台...</span>
      </div>
    );
  }

  if (!session) {
    return (
      <Login
        onAuthenticated={(newSession) => {
          setSession(newSession);
          setOfflineMode(false);
          setApiBannerDismissed(false);
          void refreshLLMSettings();
        }}
      />
    );
  }

  const userInitial = (session.user.email || "U").trim().charAt(0).toUpperCase();

  const navTabBase =
    "relative inline-flex h-[56px] items-center gap-1.5 px-1.5 xl:px-3 text-[13.5px] whitespace-nowrap transition duration-150 ease-soft disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-canvas">
      <header className="flex h-[56px] shrink-0 items-center justify-between gap-4 border-b border-line bg-paper px-5">
        <div className="flex min-w-0 items-center gap-5">
          <div className="flex shrink-0 items-center gap-2.5">
            <StudyMark />
            <span className="font-serif text-[15px] font-semibold tracking-tight text-ink-900">
              期末复习 AI 助教
            </span>
          </div>

          <nav className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setPage("subjects")}
              className={`${navTabBase} ${
                page === "subjects" ? "font-semibold text-clay-700" : "text-ink-500 hover:text-clay-600"
              }`}
            >
              <LayoutGrid className="h-[15px] w-[15px]" />
              资料库
              {page === "subjects" && (
                <span className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-clay-500" />
              )}
            </button>

            <button
              type="button"
              disabled={!activeSubject}
              onClick={() => setPage("workspace")}
              className={`${navTabBase} ${
                page === "workspace" ? "font-semibold text-clay-700" : "text-ink-500 hover:text-clay-600"
              }`}
            >
              <Columns3 className="h-[15px] w-[15px]" />
              三栏工作台
              {page === "workspace" && (
                <span className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-clay-500" />
              )}
            </button>

            <button
              type="button"
              disabled={!activeSubject}
              onClick={() => setPage("quiz")}
              className={`${navTabBase} ${
                page === "quiz" ? "font-semibold text-clay-700" : "text-ink-500 hover:text-clay-600"
              }`}
            >
              <ListChecks className="h-[15px] w-[15px]" />
              防剧透刷题
              {page === "quiz" && (
                <span className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-clay-500" />
              )}
            </button>

            <button
              type="button"
              data-testid="nav-videos-btn"
              disabled={!activeSubject}
              onClick={() => setPage("videos")}
              className={`${navTabBase} ${
                page === "videos" ? "font-medium text-clay-600" : "text-ink-500 hover:text-clay-600"
              }`}
            >
              <PlayCircle className="h-[15px] w-[15px]" />
              B站网课
              {page === "videos" && (
                <span className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-clay-500" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setPage("settings")}
              className={`${navTabBase} ${
                page === "settings" ? "font-semibold text-clay-700" : "text-ink-500 hover:text-clay-600"
              }`}
            >
              <Settings2 className="h-[15px] w-[15px]" />
              API 设置
              {page === "settings" && (
                <span className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-clay-500" />
              )}
            </button>

            {session.user.role === "admin" && !offlineMode && (
              <button
                type="button"
                onClick={() => setPage("admin")}
                className={`${navTabBase} ${
                  page === "admin" ? "font-semibold text-clay-700" : "text-ink-500 hover:text-clay-600"
                }`}
              >
                <ShieldCheck className="h-[15px] w-[15px]" />
                管理员控制台
                {page === "admin" && (
                  <span className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-clay-500" />
                )}
              </button>
            )}
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          <ExamClock key={session.user.user_id} reader={session.user.user_id} {...calendar} offline={offlineMode}
            subject={["workspace","quiz","videos"].includes(page)?activeSubject:null}
            open={sub=>{setJump(undefined);setActiveSubject(sub);setPage("workspace");}}/>
          {activeSubject && (
            <button
              type="button"
              onClick={() => setPage("workspace")}
              title={`当前学科：${activeSubject.name}`}
              className="hidden max-w-[180px] items-center gap-1.5 rounded-full border border-clay-200 bg-clay-50 px-2.5 py-1 text-xs font-medium text-clay-700 transition hover:border-clay-300 hover:bg-clay-100/70 2xl:inline-flex"
            >
              <BookOpen className="h-3.5 w-3.5 shrink-0 text-clay-500" />
              <span className="truncate">{activeSubject.name}</span>
            </button>
          )}

          <div className="flex items-center gap-2 rounded-full border border-line bg-raised p-1 2xl:pr-3">
            <div className="relative grid h-7 w-7 place-items-center rounded-full bg-clay-100 text-xs font-semibold text-clay-700">
              {userInitial}
              <span
                title={offlineMode ? "离线学习模式" : "云端已连接"}
                className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-paper ${
                  offlineMode ? "bg-ochre-500" : "bg-sage-500"
                }`}
              />
            </div>
            <span className="hidden max-w-[130px] truncate 2xl:block text-xs text-ink-700">{session.user.email}</span>
          </div>

          <button
            type="button"
            onClick={() => void handleLogout()}
            className="btn-secondary btn-sm px-2.5 text-xs text-ink-700"
          >
            <LogOut className="h-3.5 w-3.5" />
            退出
          </button>
        </div>
      </header>

      {offlineMode && <OfflineBanner onRetryOnline={() => void handleRetryOnline()} />}
      {!offlineMode && llmSettings && !llmSettings.has_api_key && !apiBannerDismissed && (
        <ApiKeyBanner
          onOpenSettings={() => setPage("settings")}
          onDismiss={() => setApiBannerDismissed(true)}
        />
      )}

      <main className="min-h-0 flex-1 overflow-auto">
        {page==="workspace" && quizReturn===activeSubject?.subject_id && <button className="btn-secondary btn-sm ml-3" onClick={()=>{setPage("quiz");setQuizReturn(null);}}>返回刚才的题目</button>}
        {page === "subjects" && (
          <Subjects reader={session.user.user_id} exams={calendar.rows} now={calendar.now}
            offlineMode={offlineMode}
            onSelectSubject={(sub, hit) => {
              setJump(hit);
              setActiveSubject(sub);
              setPage("workspace");
            }}
          />
        )}
        {page === "workspace" && activeSubject && (
          <Workspace onRelated={(sub,hit)=>{setJump(hit);setActiveSubject(sub);}} readerId={session.user.user_id} key={JSON.stringify([session.user.user_id,activeSubject.subject_id,llmSettings?.source_id,llmSettings?.provider,llmSettings?.base_url,llmSettings?.reasoning_model])} initialJump={jump} onJumpHandled={() => setJump(undefined)} subject={activeSubject} offlineMode={offlineMode} llmSettings={llmSettings} />
        )}
        {activeSubject && (page === "quiz" || (page === "workspace" && quizReturn === activeSubject.subject_id)) && (
          <div className="h-full" hidden={page !== "quiz"}><Quiz key={activeSubject.subject_id}
            onOpenSource={src => {setQuizReturn(activeSubject.subject_id);setJump(src);setPage("workspace");}}
            subject={activeSubject}
            offlineMode={offlineMode}
            onOpenVideoTopic={(topic) => {
              setVideoLaunchRequest({ section: "micro_topic", topic, nonce: Date.now() });
              setPage("videos");
            }}
          /></div>
        )}
        {page === "videos" && activeSubject && (
          <VideoHub subject={activeSubject} offlineMode={offlineMode} launchRequest={videoLaunchRequest} />
        )}
        {page === "settings" && (
          <Settings
            offlineMode={offlineMode}
            onSettingsUpdated={(updated) => setLlmSettings(updated)}
          />
        )}
        {page === "admin" && session.user.role === "admin" && <Admin />}
      </main>
    </div>
  );
}

export default App;
