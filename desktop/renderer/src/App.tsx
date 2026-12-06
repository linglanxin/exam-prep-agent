import { BookOpen, ClipboardList, Columns3, LogOut, PlayCircle, Settings as SettingsIcon, Shield } from "lucide-react";
import { useEffect, useState } from "react";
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
  const [offlineMode, setOfflineMode] = useState(false);
  const [page, setPage] = useState<NavPage>("subjects");
  const [activeSubject, setActiveSubject] = useState<SubjectItem | null>(null);
  const [llmSettings, setLlmSettings] = useState<LLMSettings | null>(null);
  const [videoLaunchRequest, setVideoLaunchRequest] = useState<VideoLaunchRequest | null>(null);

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

  async function handleRetryOnline() {
    const online = await api.checkCloudOnline();
    setOfflineMode(!online);
  }

  async function handleLogout() {
    await clearSessionCache();
    setSession(null);
    setOfflineMode(false);
    setActiveSubject(null);
    setPage("subjects");
  }

  if (booting) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        正在初始化本地工作台...
      </div>
    );
  }

  if (!session) {
    return (
      <Login
        onAuthenticated={(newSession) => {
          setSession(newSession);
          setOfflineMode(false);
          void refreshLLMSettings();
        }}
      />
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <header className="flex h-[52px] items-center justify-between border-b border-slate-200 bg-white px-5">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2 font-bold text-slate-900">
            <BookOpen className="h-4 w-4 text-indigo-600" />
            <span className="text-sm">期末复习 AI 助教</span>
          </div>
          <nav className="flex items-center gap-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => setPage("subjects")}
              className={`rounded-md px-3 py-1.5 ${page === "subjects" ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100"}`}
            >
              学科广场
            </button>
            <button
              type="button"
              disabled={!activeSubject}
              onClick={() => setPage("workspace")}
              className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 disabled:opacity-40 ${
                page === "workspace" ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Columns3 className="h-3.5 w-3.5" />
              三栏工作台
            </button>
            <button
              type="button"
              disabled={!activeSubject}
              onClick={() => setPage("quiz")}
              className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 disabled:opacity-40 ${
                page === "quiz" ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <ClipboardList className="h-3.5 w-3.5" />
              防剧透刷题
            </button>
            <button
              type="button"
              data-testid="nav-videos-btn"
              disabled={!activeSubject}
              onClick={() => setPage("videos")}
              className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 disabled:opacity-40 ${
                page === "videos" ? "bg-pink-50 text-pink-700" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <PlayCircle className="h-3.5 w-3.5" />
              B站网课
            </button>
            <button
              type="button"
              onClick={() => setPage("settings")}
              className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 ${
                page === "settings" ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <SettingsIcon className="h-3.5 w-3.5" />
              API 设置
            </button>
            {session.user.role === "admin" && !offlineMode && (
              <button
                type="button"
                onClick={() => setPage("admin")}
                className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 ${
                  page === "admin" ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                <Shield className="h-3.5 w-3.5" />
                管理员控制台
              </button>
            )}
          </nav>
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-600">
          <span>{session.user.email}</span>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            退出
          </button>
        </div>
      </header>

      {offlineMode && <OfflineBanner onRetryOnline={() => void handleRetryOnline()} />}
      {!offlineMode && llmSettings && !llmSettings.has_api_key && (
        <ApiKeyBanner onOpenSettings={() => setPage("settings")} />
      )}

      <main className="flex-1">
        {page === "subjects" && (
          <Subjects
            offlineMode={offlineMode}
            onSelectSubject={(sub) => {
              setActiveSubject(sub);
              setPage("workspace");
            }}
          />
        )}
        {page === "workspace" && activeSubject && (
          <Workspace subject={activeSubject} offlineMode={offlineMode} llmSettings={llmSettings} />
        )}
        {page === "quiz" && activeSubject && (
          <Quiz
            subject={activeSubject}
            offlineMode={offlineMode}
            onOpenVideoTopic={(topic) => {
              setVideoLaunchRequest({ section: "micro_topic", topic, nonce: Date.now() });
              setPage("videos");
            }}
          />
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
