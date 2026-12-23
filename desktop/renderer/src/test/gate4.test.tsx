import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import { MarkdownMath } from "@/components/MarkdownMath";
import { resetRuntimeConfigForTests, saveSessionCache } from "@/lib/api";
import type { LLMSettings, SubjectItem } from "@/lib/types";
import { Login } from "@/pages/Login";
import { Workspace } from "@/pages/Workspace";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Verification Gate 4 — Desktop Frontend Automated Suite", () => {
  beforeEach(() => {
    resetRuntimeConfigForTests();
    localStorage.clear();
    vi.restoreAllMocks();
    window.desktopBridge = {
      getRuntimeConfig: vi.fn().mockResolvedValue({
        localApiToken: "test-local-token-32bytes",
        localAgentUrl: "http://127.0.0.1:18765",
        cloudHelperUrl: "http://127.0.0.1:8080",
      }),
      saveSession: vi.fn().mockResolvedValue({ ok: true }),
      loadCachedSession: vi.fn().mockResolvedValue(null),
      clearSession: vi.fn().mockResolvedValue({ ok: true }),
    };
  });

  afterEach(() => {
    delete window.desktopBridge;
    vi.unstubAllGlobals();
  });

  it("1. Login dynamically toggles bootstrap token and invite code based on /api/auth/register-config", async () => {
    // Case A: has_admin=false -> shows ADMIN_BOOTSTRAP_TOKEN input
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({ require_invite_code: true, has_admin: false })
    );
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = render(<Login onAuthenticated={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("激活管理员")).toBeInTheDocument());
    fireEvent.click(screen.getByText("激活管理员"));
    expect(screen.getByTestId("bootstrap-token-input")).toBeInTheDocument();
    expect(screen.queryByTestId("invite-code-input")).not.toBeInTheDocument();
    unmount();

    // Case B: has_admin=true & require_invite_code=true -> shows invite code input
    fetchMock.mockResolvedValueOnce(jsonResponse({ require_invite_code: true, has_admin: true }));
    const { unmount: unmount2 } = render(<Login onAuthenticated={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("学生注册")).toBeInTheDocument());
    fireEvent.click(screen.getByText("学生注册"));
    expect(screen.getByTestId("invite-code-input")).toBeInTheDocument();
    unmount2();

    // Case C: has_admin=true & require_invite_code=false -> hides invite code input
    fetchMock.mockResolvedValueOnce(jsonResponse({ require_invite_code: false, has_admin: true }));
    render(<Login onAuthenticated={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("学生注册")).toBeInTheDocument());
    fireEvent.click(screen.getByText("学生注册"));
    expect(screen.queryByTestId("invite-code-input")).not.toBeInTheDocument();
    expect(screen.getByTestId("open-register-hint")).toBeInTheDocument();
  });

  it.each(["citation jump", "cancel follow-up", "dialog exception and unmount"])("Workspace chat %s", async scenario => {
    const subject: SubjectItem = {
      subject_id: "sub_ds",
      name: "数据结构",
      book_title: "数据结构（C语言版）",
      isbn: "9787302147510",
    };
    const llmSettings: LLMSettings = {
      has_api_key: true,
      provider: "deepseek",
      base_url: "https://api.deepseek.com",
      fast_model: "deepseek-flash",
      reasoning_model: "deepseek-v4-pro",
      supports_web_search: scenario==="dialog exception and unmount",
      api_key_masked: "sk-****1234",
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      // Verify X-Local-Token header is attached to every local_agent call
      const headers = new Headers(init?.headers);
      if (url.includes("127.0.0.1:18765")) {
        expect(headers.get("X-Local-Token")).toBe("test-local-token-32bytes");
      }

      if (url.endsWith("/local/subjects/sub_ds/materials")) {
        return jsonResponse({
          materials: [
            {
              material_id: "mat_sort", revision_id:"rev1",
              subject_id: "sub_ds",
              chapter_id: null,
              filename: "第05章_内部排序.pptx",
              category: "slides",
              preview_rel_path: "subjects/sub_ds/previews/mat_sort.pdf",
              page_count: 25,
              status: "ready",
              created_at: "2026-12-01T00:00:00Z",
            },
          ],
        });
      }
      if (url.includes("/local/files/preview/mat_sort")) {
        return new Response(new Uint8Array([37, 80, 68, 70, 45]), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }
      if (url.endsWith("/local/subjects/sub_ds/chat/stream")) {
        const {request_id,session_id}=JSON.parse(String(init?.body));
        const data={
          answer_md: "快速排序的平均时间复杂度为 $O(n \\log n)$ [S1]。",
          badge: "local_slides",
          top_score: 0.88,
          warning_banner: null,
          sources: [
            {
              ref_id: "S1",
              material_id: "mat_sort",
              filename: "第05章_内部排序.pptx",
              preview_page_no: 14,
              chunk_id: "chk_1",
              snippet: "快速排序基于分治思想...",
            },
          ],
          web_sources: [],
        };
        return new Response([{type:"result",data},{type:"done"}].map(e=>JSON.stringify({...e,request_id,session_id})+"\n").join(""));

      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const view=render(<Workspace subject={subject} offlineMode={false} llmSettings={llmSettings} />);

    // Initial PDF page is 1
    await waitFor(() => expect(screen.getByTestId("pdf-current-page")).toHaveTextContent("1"));

    // Ask question and click [S1] badge
    const textarea = screen.getByPlaceholderText(/输入概念或题目/);
    fireEvent.change(textarea, { target: { value: "快速排序复杂度？" } });
    if(scenario==="dialog exception and unmount"){
      const show=HTMLDialogElement.prototype.showModal;
      HTMLDialogElement.prototype.showModal=vi.fn().mockImplementationOnce(()=>{throw Error("dialog failure");});
      try {
        fireEvent.click(screen.getByTestId("chat-send-btn"));
        await screen.findByText(/dialog failure/);
        expect(document.querySelector("dialog")).toBeNull();
        expect(textarea).toHaveValue("快速排序复杂度？");
        fireEvent.click(screen.getByTestId("chat-send-btn"));
        expect(document.querySelector("dialog")).not.toBeNull();
        view.unmount();
        await Promise.resolve();
        expect(document.querySelector("dialog")).toBeNull();
        expect(fetchMock.mock.calls.some(([url])=>String(url).endsWith("/chat/stream"))).toBe(false);
      } finally {HTMLDialogElement.prototype.showModal=show;}
      return;
    }
    fireEvent.click(screen.getByTestId("chat-send-btn"));

    const citationBtn = await screen.findByTestId("citation-S1");
    if(scenario==="cancel follow-up"){
      fireEvent.click(screen.getByText("追问"));
      fireEvent.change(textarea,{target:{value:"保留草稿"}});
      const cancel=screen.getByText("取消追问");
      expect(cancel).toHaveAttribute("type","button");
      fireEvent.click(cancel);
      expect(textarea).toHaveValue("保留草稿");
      expect(fetchMock.mock.calls.filter(([url])=>String(url).endsWith("/chat/stream"))).toHaveLength(1);
      return;
    }
    fireEvent.change(textarea, {target:{value:"那第二个呢？"}});
    fireEvent.keyDown(textarea,{key:"Enter"});
    await waitFor(()=>expect(screen.getAllByTestId("citation-S1")).toHaveLength(2));
    const calls=fetchMock.mock.calls.filter(([url])=>String(url).endsWith("/chat/stream"));
    const last=JSON.parse(String(calls[1][1]?.body));
    expect(last.history[0].question).toBe("快速排序复杂度？");
    expect(last.page).toBe(1);
    expect(last.materials).toEqual([{material_id:"mat_sort",revision_id:"rev1"}]);
    expect(citationBtn).toHaveTextContent("[S1] P14");
    fireEvent.click(screen.getAllByTestId("citation-S1")[0]);
    const strips=screen.getAllByTestId("source-strip-S1");
    expect(strips[0].className).toContain("border-clay-400");
    expect(strips[1].className).not.toContain("border-clay-400");

    await waitFor(() => expect(screen.getByTestId("pdf-current-page")).toHaveTextContent("14"));
    fireEvent.change(textarea, {target:{value:"接着呢？"}});
    fireEvent.keyDown(textarea,{key:"Enter"});
    await waitFor(()=>expect(screen.getAllByTestId("citation-S1")).toHaveLength(3));
    const requests=()=>fetchMock.mock.calls.filter(([url])=>String(url).endsWith("/chat/stream"))
      .map(call=>JSON.parse(String(call[1]?.body)));
    expect(requests()[2].page).toBe(14);
    expect(requests()[2].history).toHaveLength(2);
    fireEvent.click(screen.getAllByText("追问")[0]);
    fireEvent.change(textarea, {target:{value:"举个例子"}});
    fireEvent.keyDown(textarea,{key:"Enter"});
    await waitFor(()=>expect(requests()).toHaveLength(4));
    expect(requests()[3].page).toBe(1);
    expect(requests()[3].history).toHaveLength(1);
    fireEvent.click(screen.getAllByText("插入笔记")[0]);
    const editor=screen.getByPlaceholderText(/使用 Markdown/) as HTMLTextAreaElement;
    expect(editor.value).toContain("快速排序复杂度");
    fireEvent.change(editor,{target:{value:"前文[[后文",selectionStart:4,selectionEnd:4}});
    fireEvent.click(await screen.findByText(/^[/] .*pptx$/i));
    expect(editor.value).toBe("前文[[第05章_内部排序.pptx]]后文");
    fireEvent.click(screen.getByText("实时预览"));
    expect(screen.getByLabelText("笔记预览")).toHaveTextContent("后文");
    expect(screen.getByTestId("pdf-preview-pane")).toBeInTheDocument();
  });

  it("isolates Codex history and does not fall back to the configured API",async()=>{
    const fetchMock=vi.fn(async(_input:RequestInfo|URL)=>jsonResponse({materials:[],chapters:[]}));
    vi.stubGlobal("fetch",fetchMock);
    const requests:unknown[]=[];
    window.desktopBridge!.studyBridge=vi.fn(async(op:string,value?:unknown)=>{
      if(op==="client-ready") return true;
      if(op==="client-ask"){
        requests.push(value);
        if(requests.length===2) throw new Error("Codex 额度不足或限流");
        return {answer_md:"模拟独立回答",badge:"model_derived",sources:[],web_sources:[]};
      }
    });
    render(<Workspace subject={{subject_id:"sub",name:"课",isbn:null,book_title:null}}
      offlineMode={false} llmSettings={{provider:"deepseek",has_api_key:true,base_url:"https://api.deepseek.com",
      reasoning_model:"deepseek-v4-pro",fast_model:"deepseek-flash",api_key_masked:null,supports_web_search:false}}/>);
    const source=await screen.findByLabelText("AI 来源");
    const input=screen.getByPlaceholderText(/输入概念或题目/);
    const send=(query:string)=>{
      fireEvent.change(input,{target:{value:query}});
      fireEvent.click(screen.getByTestId("chat-send-btn"));
    };
    expect(source).toHaveValue("api");
    fireEvent.change(source,{target:{value:"codex"}});
    send("问题一");
    await screen.findByText("模拟独立回答");
    fireEvent.change(source,{target:{value:"api"}});
    expect(screen.queryByText("模拟独立回答")).toBeNull();
    fireEvent.change(source,{target:{value:"codex"}});
    expect(screen.getByText("模拟独立回答")).toBeTruthy();
    send("问题二");
    await screen.findByText("Codex 额度不足或限流");
    expect(requests).toHaveLength(2);
    expect(requests[1]).toMatchObject({context:{query:"问题二",history:[{question:"问题一",answer:"模拟独立回答"}]}});
    expect(fetchMock.mock.calls.flat().some(arg=>String(arg).includes("/chat"))).toBe(false);
  });

  it("never sends on Enter without a key and can still pack the question",async()=>{
    const fetchMock=vi.fn(async(input:RequestInfo|URL)=>{
      const url=String(input);
      return jsonResponse(url.endsWith("/prompt-pack")?{prompt_text:"仅复制",sources:[]}:{materials:[],chapters:[]});
    });
    vi.stubGlobal("fetch",fetchMock);
    render(<Workspace subject={{subject_id:"sub",name:"课",isbn:null,book_title:null}}
      offlineMode={false} llmSettings={null}/>);
    const text=screen.getByPlaceholderText(/输入概念或题目/);
    fireEvent.change(text,{target:{value:"题目"}});
    fireEvent.keyDown(text,{key:"Enter"});
    expect(screen.getByTestId("chat-send-btn")).toBeDisabled();
    fireEvent.click(screen.getByTestId("prompt-pack-btn"));
    await screen.findByText("仅复制");
    expect(fetchMock.mock.calls.some(([url])=>String(url).includes("/chat"))).toBe(false);
  });

  it("3. Network outage auto-enters 7-day offline study mode with local PDF and cached quiz review", async () => {
    const cachedSession = {
      accessToken: "cached-jwt-token",
      expiresAt: "2026-12-08T00:00:00Z",
      cachedAt: Date.now(),
      user: { user_id: "usr_1", email: "stu@pku.edu.cn", role: "student" as const },
    };
    await saveSessionCache(cachedSession);
    if (window.desktopBridge) {
      window.desktopBridge.loadCachedSession = vi.fn().mockResolvedValue(cachedSession);
    }

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      // Simulate cloud_helper unreachable (network offline)
      if (url.includes("127.0.0.1:8080/health")) {
        throw new TypeError("Failed to fetch");
      }
      if (url.endsWith("/local/settings/llm")) {
        return jsonResponse({
          has_api_key: false,
          provider: "deepseek",
          base_url: "https://api.deepseek.com",
          fast_model: "deepseek-flash",
          reasoning_model: "deepseek-v4-pro",
          supports_web_search: true,
          api_key_masked: null,
        });
      }
      if (url.endsWith("/local/subjects")) {
        return jsonResponse({
          subjects: [
            {
              subject_id: "sub_os",
              name: "操作系统",
              book_title: "计算机操作系统",
              isbn: null,
              chapter_count: 2,
              material_count: 1,
              question_count: 1,
            },
          ],
        });
      }
      if (url.endsWith("/local/subjects/sub_os/materials")) {
        return jsonResponse({
          materials: [
            {
              material_id: "mat_os1",
              subject_id: "sub_os",
              chapter_id: null,
              filename: "进程调度.pdf",
              category: "slides",
              preview_rel_path: "subjects/sub_os/previews/mat_os1.pdf",
              page_count: 10,
              status: "ready",
              created_at: "2026-12-01T00:00:00Z",
            },
          ],
        });
      }
      if (url.includes("/local/files/preview/mat_os1")) {
        return new Response(new Uint8Array([37, 80, 68, 70, 45]), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }
      if (url.includes("/local/subjects/sub_os/questions")) {
        const reveal = url.includes("reveal_cached=true");
        return jsonResponse({
          questions: [
            {
              question_id: "q_os1",
              subject_id: "sub_os",
              chapter_id: null,
              question_type: "choice",
              stem_md: "死锁的四个必要条件不包括（ ）",
              options: ["A", "B", "C", "D"],
              figure_urls: [],
              has_cached_answer: true,
              reference_answer_md: reveal ? "正确答案：D。抢占式调度不属于死锁必要条件。" : null,
              last_feedback_md: reveal ? "上次练习已掌握。" : null,
              sources: reveal ? [{material_id:"mat_os1",ref_id:"S1",chunk_id:"c",filename:"进程调度.pdf",preview_page_no:3,snippet:""}] : [],
              mastery_level: "mastered",
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);

    // Offline banner renders automatically
    await waitFor(() => expect(screen.getByTestId("offline-banner")).toBeInTheDocument());

    // Enter subject -> local PDF preview renders while local-only import is enabled
    fireEvent.click(await screen.findByText("操作系统"));
    await waitFor(() => expect(screen.getByTestId("pdf-preview-pane")).toBeInTheDocument());
    const uploadToggle=screen.getByTestId("section-toggle-upload");
    expect(uploadToggle).toHaveAttribute("aria-expanded","true");
    expect(screen.getByRole("button",{name:"导入 ZIP"})).toBeEnabled();
    expect(screen.getByTestId("upload-material-input")).toBeEnabled();
    expect(screen.getByTestId("upload-material-input")).toHaveAttribute("accept",".pdf,.md,.markdown");

    // Switch to Quiz -> default hides answer, clicking reveal_cached displays cached explanation offline
    fireEvent.click(screen.getByText("防剧透刷题"));
    const revealBtn = await screen.findByTestId("reveal-cached-q_os1");
    expect(screen.queryByTestId("cached-answer-q_os1")).not.toBeInTheDocument();
    fireEvent.click(revealBtn);

    const cachedBox = await screen.findByTestId("cached-answer-q_os1");
    expect(cachedBox).toHaveTextContent("正确答案：D");
    fireEvent.click(screen.getByRole("button",{name:"打开 进程调度.pdf 第 3 页"}));
    await waitFor(()=>expect(screen.getByTestId("pdf-current-page")).toHaveTextContent("3"));
    fireEvent.click(screen.getByRole("button",{name:"返回刚才的题目"}));
    expect(screen.getByTestId("cached-answer-q_os1")).toBeVisible();
    expect(screen.getByTestId("cached-answer-q_os1")).toHaveTextContent("正确答案：D");
  });

  it("4. Malicious <script> and onerror XSS payloads in LLM output are sanitized cleanly", () => {
    const globalRef = window as unknown as { __xssExecuted?: boolean };
    globalRef.__xssExecuted = false;

    const malicious =
      '安全内容 <script>window.__xssExecuted = true;</script><img src="x" onerror="window.__xssExecuted = true" /> 公式 $E = mc^2$';

    const { container } = render(<MarkdownMath content={malicious} />);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.innerHTML).not.toContain("<script");
    expect(container.innerHTML).not.toContain("onerror");
    expect(globalRef.__xssExecuted).toBe(false);
    expect(container.textContent).toContain("安全内容");
  });
});
