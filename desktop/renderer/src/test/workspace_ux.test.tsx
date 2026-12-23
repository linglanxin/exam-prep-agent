import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRuntimeConfigForTests, setAccessToken } from "@/lib/api";
import type { LLMSettings, MaterialItem, SubjectItem } from "@/lib/types";
import { Workspace } from "@/pages/Workspace";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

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
  supports_web_search: true,
  api_key_masked: "sk-****1234",
};

describe("Workspace UX fixes: Category Tree, Batch Upload, Double-Click Preview & Context Menu", () => {
  let openRawMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetRuntimeConfigForTests();
    localStorage.clear();
    vi.restoreAllMocks();
    setAccessToken("cloud-jwt-token");
    openRawMock = vi.fn().mockResolvedValue({ ok: true });
    window.desktopBridge = {
      getRuntimeConfig: vi.fn().mockResolvedValue({
        localApiToken: "test-local-token-32bytes",
        localAgentUrl: "http://127.0.0.1:18765",
        cloudHelperUrl: "http://127.0.0.1:8080",
        pdfjsAssetBaseUrl: "/pdfjs",
      }),
      saveSession: vi.fn().mockResolvedValue({ ok: true }),
      loadCachedSession: vi.fn().mockResolvedValue(null),
      clearSession: vi.fn().mockResolvedValue({ ok: true }),
      openMaterialRawFile: openRawMock,
    };
  });

  afterEach(() => {
    delete window.desktopBridge;
    vi.unstubAllGlobals();
  });

  it("1. Groups materials by category, hides empty ones, sorts naturally, and toggles collapse via chevron & double-click", async () => {
    const materials: MaterialItem[] = [
      {
        material_id: "mat_s3",
        subject_id: "sub_ds",
        chapter_id: null,
        filename: "3.4 树与二叉树.pptx",
        category: "slides",
        raw_rel_path: "subjects/sub_ds/raw/mat_s3.pptx",
        preview_rel_path: "subjects/sub_ds/previews/mat_s3.pdf",
        page_count: 27,
        status: "ready",
        created_at: "2026-12-01T00:00:00Z",
      },
      {
        material_id: "mat_s10",
        subject_id: "sub_ds",
        chapter_id: null,
        filename: "1.10 栈与队列.pptx",
        category: "slides",
        raw_rel_path: "subjects/sub_ds/raw/mat_s10.pptx",
        preview_rel_path: "subjects/sub_ds/previews/mat_s10.pdf",
        page_count: 19,
        status: "ready",
        created_at: "2026-12-01T00:00:01Z",
      },
      {
        material_id: "mat_s2",
        subject_id: "sub_ds",
        chapter_id: null,
        filename: "1.2 线性表.pptx",
        category: "slides",
        raw_rel_path: "subjects/sub_ds/raw/mat_s2.pptx",
        preview_rel_path: "subjects/sub_ds/previews/mat_s2.pdf",
        page_count: 22,
        status: "ready",
        created_at: "2026-12-01T00:00:02Z",
      },
      {
        material_id: "mat_tb1",
        subject_id: "sub_ds",
        chapter_id: null,
        filename: "数据结构教材.pdf",
        category: "textbook",
        raw_rel_path: "subjects/sub_ds/raw/mat_tb1.pdf",
        preview_rel_path: "subjects/sub_ds/previews/mat_tb1.pdf",
        page_count: 198,
        status: "ready",
        created_at: "2026-12-01T00:00:03Z",
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/local/subjects/sub_ds/materials")) {
          return jsonResponse({ materials });
        }
        if (url.includes("/local/files/preview/")) {
          return new Response(new Uint8Array([37, 80, 68, 70, 45]), {
            status: 200,
            headers: { "Content-Type": "application/pdf" },
          });
        }
        return jsonResponse({}, 404);
      })
    );

    render(<Workspace subject={subject} offlineMode={false} llmSettings={llmSettings} />);

    // Textbook and slides exist; exam_paper/examples/syllabus should NOT appear
    const textbookFolder = await screen.findByTestId("category-folder-textbook");
    const slidesFolder = await screen.findByTestId("category-folder-slides");
    expect(textbookFolder).toHaveTextContent("教材 (1)");
    expect(slidesFolder).toHaveTextContent("课件 (3)");
    expect(screen.queryByTestId("category-folder-exam_paper")).not.toBeInTheDocument();
    expect(screen.queryByTestId("category-folder-examples")).not.toBeInTheDocument();
    expect(screen.queryByTestId("category-folder-syllabus")).not.toBeInTheDocument();

    // Natural sort order inside slides: 1.2 -> 1.10 -> 3.4
    const slideItems = within(slidesFolder).getAllByRole("listitem");
    expect(slideItems.map((el) => el.textContent)).toEqual([
      expect.stringContaining("1.2 线性表.pptx"),
      expect.stringContaining("1.10 栈与队列.pptx"),
      expect.stringContaining("3.4 树与二叉树.pptx"),
    ]);

    // Click chevron collapses slides folder
    fireEvent.click(screen.getByTestId("category-toggle-slides"));
    expect(screen.queryByTestId("material-item-mat_s2")).not.toBeInTheDocument();

    // Double-click folder header expands slides folder again
    fireEvent.doubleClick(within(slidesFolder).getByText("课件 (3)"));
    expect(screen.getByTestId("material-item-mat_s2")).toBeInTheDocument();
  });

  it("2. Double-clicking / clicking material loads preview & '用系统默认程序打开原件' invokes desktopBridge", async () => {
    const materials: MaterialItem[] = [
      {
        material_id: "mat_1",
        subject_id: "sub_ds",
        chapter_id: null,
        filename: "1.1 绪论.pptx",
        category: "slides",
        raw_rel_path: "subjects/sub_ds/raw/mat_1.pptx",
        preview_rel_path: "subjects/sub_ds/previews/mat_1.pdf",
        page_count: 12,
        status: "ready",
        created_at: "2026-12-01T00:00:00Z",
      },
      {
        material_id: "mat_2",
        subject_id: "sub_ds",
        chapter_id: null,
        filename: "2.1 栈.pptx",
        category: "slides",
        raw_rel_path: "subjects/sub_ds/raw/mat_2.pptx",
        preview_rel_path: "subjects/sub_ds/previews/mat_2.pdf",
        page_count: 27,
        status: "ready",
        created_at: "2026-12-01T00:00:01Z",
      },
    ];

    const previewCalls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/local/subjects/sub_ds/materials")) {
          return jsonResponse({ materials });
        }
        if (url.includes("/local/files/preview/")) {
          previewCalls.push(url);
          return new Response(new Uint8Array([37, 80, 68, 70, 45]), {
            status: 200,
            headers: { "Content-Type": "application/pdf" },
          });
        }
        return jsonResponse({}, 404);
      })
    );

    render(<Workspace subject={subject} offlineMode={false} llmSettings={llmSettings} />);

    const item2 = await screen.findByTestId("material-item-mat_2");
    fireEvent.doubleClick(item2);

    await waitFor(() => {
      expect(screen.getByTestId("pdf-preview-pane")).toHaveTextContent("2.1 栈.pptx");
      expect(previewCalls.some((u) => u.endsWith("/local/files/preview/mat_2"))).toBe(true);
    });

    fireEvent.click(screen.getByTestId("open-raw-file-btn"));
    expect(openRawMock).toHaveBeenCalledWith("subjects/sub_ds/raw/mat_2.pptx");
  });

  it("3. Multi-file selection and drag-and-drop import all files sequentially with batch progress", async () => {
    const materials: MaterialItem[] = [];
    const uploadedNames: string[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/local/subjects/sub_ds/materials") && (!init?.method || init.method === "GET")) {
          return jsonResponse({ materials: [...materials] });
        }
        if (url.endsWith("/local/subjects/sub_ds/materials") && init?.method === "POST") {
          const form = init.body as FormData;
          const f = form.get("file") as File;
          uploadedNames.push(f.name);
          const idx = uploadedNames.length;
          const mid = `mat_up_${idx}`;
          materials.push({
            material_id: mid,
            subject_id: "sub_ds",
            chapter_id: null,
            filename: f.name,
            category: "slides",
            raw_rel_path: `subjects/sub_ds/raw/${mid}.pptx`,
            preview_rel_path: `subjects/sub_ds/previews/${mid}.pdf`,
            page_count: 10 + idx,
            status: "ready",
            created_at: `2026-12-01T00:00:0${idx}Z`,
          });
          return jsonResponse({ task_id: `task_${idx}`, status: "pending", progress_pct: 0, stage: "queued" }, 202);
        }
        if (url.includes("/local/tasks/")) {
          return jsonResponse({
            task_id: url.split("/").pop(),
            status: "done",
            progress_pct: 100,
            stage: "completed",
            material_ids: ["mat_up_1"],
            error: null,
          });
        }
        if (url.includes("/local/files/preview/")) {
          return new Response(new Uint8Array([37, 80, 68, 70, 45]), {
            status: 200,
            headers: { "Content-Type": "application/pdf" },
          });
        }
        return jsonResponse({}, 404);
      })
    );

    render(<Workspace subject={subject} offlineMode={false} llmSettings={llmSettings} />);

    const input = await screen.findByTestId("upload-material-input");
    expect(input).toHaveAttribute("multiple");

    const fileA = new File(["a"], "1.1_绪论.pptx", { type: "application/pptx" });
    const fileB = new File(["b"], "1.2_线性表.pptx", { type: "application/pptx" });
    const fileC = new File(["c"], "1.3_链表.ppt", { type: "application/vnd.ms-powerpoint" });

    fireEvent.change(input, { target: { files: [fileA, fileB, fileC] } });

    await waitFor(() => expect(uploadedNames).toEqual(["1.1_绪论.pptx", "1.2_线性表.pptx", "1.3_链表.ppt"]));
    await waitFor(() => expect(screen.getByTestId("category-folder-slides")).toHaveTextContent("课件 (3)"));

    // Also test drag-and-drop with 2 files
    const dropzone = screen.getByTestId("upload-dropzone");
    const fileD = new File(["d"], "2.1_栈.pptx", { type: "application/pptx" });
    const fileE = new File(["e"], "2.2_队列.pptx", { type: "application/pptx" });
    fireEvent.drop(dropzone, { dataTransfer: { files: [fileD, fileE] } });

    await waitFor(() => expect(uploadedNames).toHaveLength(5));
    await waitFor(() => expect(screen.getByTestId("category-folder-slides")).toHaveTextContent("课件 (5)"));
  });

  it("4. Right-click context menu supports secondary category submenu, preview regeneration, and confirmed move to trash", async () => {
    let materials: MaterialItem[] = [
      {
        material_id: "mat_a",
        subject_id: "sub_ds",
        chapter_id: null,
        filename: "模拟卷A.pdf",
        category: "slides",
        raw_rel_path: "subjects/sub_ds/raw/mat_a.pdf",
        preview_rel_path: "subjects/sub_ds/previews/mat_a.pdf",
        page_count: 0,
        status: "preview_failed",
        preview_error: "云端转 PDF 失败: 临时测试错误",
        created_at: "2026-12-01T00:00:00Z",
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/local/subjects/sub_ds/materials")) {
          return jsonResponse({ materials });
        }
        if (url.endsWith("/local/materials/mat_a") && init?.method === "PATCH") {
          const body = JSON.parse(String(init.body));
          materials = materials.map((m) => (m.material_id === "mat_a" ? { ...m, category: body.category } : m));
          return jsonResponse(materials[0]);
        }
        if (url.endsWith("/local/materials/mat_a/regenerate-preview") && init?.method === "POST") {
          materials = materials.map((m) =>
            m.material_id === "mat_a" ? { ...m, status: "ready", preview_error: null, page_count: 8 } : m
          );
          return jsonResponse(materials[0]);
        }
        if (url.endsWith("/local/subjects/sub_ds/library") && init?.method === "PATCH") {
          expect(JSON.parse(String(init.body))).toEqual({ material_ids: ["mat_a"], trashed: true });
          materials = [];
          return jsonResponse({ updated: 1 });
        }
        if (url.includes("/local/files/preview/mat_a")) {
          return new Response(new Uint8Array([37, 80, 68, 70, 45]), {
            status: 200,
            headers: { "Content-Type": "application/pdf" },
          });
        }
        return jsonResponse({}, 404);
      })
    );

    render(<Workspace subject={subject} offlineMode={false} llmSettings={llmSettings} />);

    // Preview failed material shows error + retry button in middle pane
    const itemA = await screen.findByTestId("material-item-mat_a");
    expect(itemA).toHaveTextContent("预览失败");
    await waitFor(() => expect(screen.getByTestId("pdf-preview-error")).toHaveTextContent("云端转 PDF 失败"));
    expect(screen.getByTestId("retry-preview-btn")).toBeInTheDocument();

    // Right-click opens custom context menu
    fireEvent.contextMenu(itemA, { clientX: 120, clientY: 160 });
    expect(screen.getByTestId("material-context-menu")).toBeInTheDocument();

    // Hover/click category trigger opens secondary submenu -> move to exam_paper
    fireEvent.mouseEnter(screen.getByTestId("ctx-category-trigger").parentElement!);
    expect(screen.getByTestId("ctx-category-submenu")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("ctx-category-opt-exam_paper"));

    await waitFor(() => expect(screen.getByTestId("category-folder-exam_paper")).toHaveTextContent("试卷 (1)"));
    expect(screen.queryByTestId("category-folder-slides")).not.toBeInTheDocument();

    // Regenerate preview via context menu
    fireEvent.contextMenu(screen.getByTestId("material-item-mat_a"), { clientX: 120, clientY: 160 });
    fireEvent.click(screen.getByTestId("ctx-regenerate-preview"));

    await waitFor(() => expect(screen.getByTestId("material-item-mat_a")).toHaveTextContent("8 页"));
    await waitFor(() => expect(screen.queryByTestId("pdf-preview-error")).not.toBeInTheDocument());

    // Delete via context menu -> confirmation dialog -> confirms & clears middle pane
    fireEvent.contextMenu(screen.getByTestId("material-item-mat_a"), { clientX: 120, clientY: 160 });
    fireEvent.click(screen.getByTestId("ctx-delete"));

    expect(screen.getByTestId("delete-material-modal")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("confirm-delete-material-btn"));

    await waitFor(() => expect(screen.queryByTestId("material-item-mat_a")).not.toBeInTheDocument());
    expect(screen.queryByTestId("pdf-preview-pane")).not.toBeInTheDocument();
  });

  it("5. Dragging left/right dividers resizes the 3 panes with clamping, localStorage persistence, and double-click reset", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/local/subjects/sub_ds/materials")) {
          return jsonResponse({ materials: [] });
        }
        return jsonResponse({}, 404);
      })
    );

    render(<Workspace subject={subject} offlineMode={false} llmSettings={llmSettings} />);

    const container = await screen.findByTestId("workspace-three-pane");
    vi.spyOn(container, "getBoundingClientRect").mockReturnValue({
      width: 1000,
      height: 800,
      top: 0,
      left: 0,
      right: 1000,
      bottom: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const leftPane = screen.getByTestId("workspace-pane-left");
    const middlePane = screen.getByTestId("workspace-pane-middle");
    const rightPane = screen.getByTestId("workspace-pane-right");
    const leftHandle = screen.getByTestId("resize-handle-left");
    const rightHandle = screen.getByTestId("resize-handle-right");

    // Default 20% / 40% / 40%
    expect(leftPane).toHaveStyle({ width: "20%" });
    expect(middlePane).toHaveStyle({ width: "40%" });
    expect(rightPane).toHaveStyle({ width: "40%" });

    // Drag left divider right by +100px (+10% of 1000px): left 20%->30%, middle 40%->30%, right stays 40%
    fireEvent.mouseDown(leftHandle, { clientX: 200 });
    fireEvent.mouseMove(window, { clientX: 300 });
    fireEvent.mouseUp(window);

    expect(leftPane).toHaveStyle({ width: "30%" });
    expect(middlePane).toHaveStyle({ width: "30%" });
    expect(rightPane).toHaveStyle({ width: "40%" });

    // Drag right divider right by +80px (+8%): left stays 30%, middle 30%->38%, right 40%->32%
    fireEvent.mouseDown(rightHandle, { clientX: 600 });
    fireEvent.mouseMove(window, { clientX: 680 });
    fireEvent.mouseUp(window);

    expect(leftPane).toHaveStyle({ width: "30%" });
    expect(middlePane).toHaveStyle({ width: "38%" });
    expect(rightPane).toHaveStyle({ width: "32%" });

    // Verify widths persisted in localStorage
    const saved = JSON.parse(localStorage.getItem("exam_prep_workspace_pane_widths_v1") || "{}");
    expect(saved).toEqual({ leftPct: 30, middlePct: 38 });

    // Clamping: extreme drag left on left divider must not collapse left pane below 200px (20%)
    fireEvent.mouseDown(leftHandle, { clientX: 300 });
    fireEvent.mouseMove(window, { clientX: -500 });
    fireEvent.mouseUp(window);
    expect(leftPane).toHaveStyle({ width: "20%" });

    // Double-click either divider resets to 20% / 40% / 40%
    fireEvent.doubleClick(rightHandle);
    expect(leftPane).toHaveStyle({ width: "20%" });
    expect(middlePane).toHaveStyle({ width: "40%" });
    expect(rightPane).toHaveStyle({ width: "40%" });
  });
  it("returns from a search hit and restores per-user, per-version PDF reading state", async () => {
    const pdf = { material_id: "book", revision_id: "v1", filename: "书.pdf", status: "ready",
      category: "textbook", page_count: 42, created_at: "2026-01-01" };
    const note = { ...pdf, material_id: "note", filename: "摘要.md", category: "notes", page_count: 1 };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/materials")) return jsonResponse({ materials: [note, pdf] });
      if (String(input).endsWith("/chapters")) return jsonResponse({ chapters: [] });
      return new Response("sample");
    }));
    const props = { subject, offlineMode: false, llmSettings, readerId: "reader" };
    const hit = { material_id: "book", preview_page_no: 36 };
    let screenA = render(<Workspace {...props} initialJump={hit} />);
    expect(await screen.findByTestId("pdf-current-page")).toHaveTextContent("36");
    fireEvent.click(screen.getByTestId("pdf-zoom-in"));
    fireEvent.click(screen.getByLabelText("本页书签"));
    fireEvent.click(screen.getByTestId("material-item-note"));
    fireEvent.click(screen.getByLabelText("返回上一个阅读位置"));
    expect(await screen.findByTestId("pdf-current-page")).toHaveTextContent("36");
    screenA.unmount();
    screenA = render(<Workspace {...props} />);
    expect(await screen.findByTestId("pdf-current-page")).toHaveTextContent("36");
    expect(screen.getByTestId("pdf-zoom-reset")).toHaveTextContent("115%");
    expect(screen.getByLabelText("本页书签")).toHaveAttribute("aria-pressed", "true");
    screenA.unmount();
    const screenB = render(<Workspace {...props} readerId="other" />);
    await screen.findByTestId("markdown-preview-pane");
    screenB.unmount();
    pdf.revision_id = "v2";
    render(<Workspace {...props} />);
    expect(await screen.findByTestId("pdf-current-page")).toHaveTextContent("1");
    expect(screen.getByTestId("pdf-zoom-reset")).toHaveTextContent("100%");
    expect(screen.getByLabelText("本页书签")).toHaveAttribute("aria-pressed", "false");
  });

  it("reviews conflicts without silent copies and moves a resource independently of its chapter", async () => {
    const note = { material_id: "md_a", category: "notes", filename: "摘要.md", folder: "章节",
      chapter_id: "original", revision_id: "rev", status: "ready", page_count: 1 };
    const modes: string[] = [];
    const changes: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/materials") && init?.method === "POST") {
        modes.push(String((init.body as FormData).get("import_mode")));
        return jsonResponse({ task_id: "review" }, 202);
      }
      if (url.endsWith("/tasks/review")) return jsonResponse({ status: "done",
        stage: modes.length === 1 ? "changed" : "completed", material_ids: ["md_a"] });
      if (url.endsWith("/library")) {
        const body = JSON.parse(String(init?.body));
        changes.push(body);
        note.folder = body.folder;
        return jsonResponse({ updated: 1 });
      }
      if (url.endsWith("/materials")) return jsonResponse({ materials: [note] });
      if (url.endsWith("/chapters")) return jsonResponse({ chapters: [] });
      return new Response("# 摘要");
    }));
    render(<Workspace subject={subject} offlineMode={false} llmSettings={llmSettings} />);
    fireEvent.click(await screen.findByLabelText("选择 摘要.md"));
    fireEvent.change(screen.getByLabelText("整理内容"), { target: { value: "重点/单元" } });
    fireEvent.click(screen.getByText("应用"));
    await waitFor(() => expect(changes).toEqual([{ material_ids: ["md_a"], folder: "重点/单元" }]));
    fireEvent.change(screen.getByTestId("upload-folder-input"), { target: { files: [new File(["x"], "摘要.md")] } });
    const copy = await screen.findByText("另存副本");
    expect(modes).toEqual(["review"]);
    fireEvent.click(copy);
    await waitFor(() => expect(modes).toEqual(["review", "copy"]));
  });

  it("shows folder and ZIP actions and sends selected ZIP via offline upload without using a model",async()=>{
    const uploads: FormData[]=[];
    vi.stubGlobal("fetch",vi.fn(async(url:string,init?:RequestInit)=>{
      if(url.endsWith("/materials") && init?.method==="POST"){uploads.push(init.body as FormData);return jsonResponse({task_id:"tZip"},202);}
      if(url.endsWith("/tasks/tZip"))return jsonResponse({status:"done",stage:"completed"});
      if(url.endsWith("/materials"))return jsonResponse({materials:[]});
      if(url.endsWith("/chapters"))return jsonResponse({chapters:[]});
      return jsonResponse({},404);
    }));
    render(<Workspace subject={subject} readerId="synthetic-student" offlineMode={true} llmSettings={llmSettings}/>);
    const input=screen.getByTestId("upload-zip-input");
    const chooser=vi.spyOn(input,"click");
    expect(screen.getByRole("button",{name:"导入文件夹"})).toBeVisible();
    fireEvent.click(screen.getByRole("button",{name:"导入 ZIP"}));
    expect(chooser).toHaveBeenCalledOnce();
    fireEvent.change(input,{target:{files:[new File(["fixture"],"笔记.zip")]}});
    await waitFor(()=>expect(uploads).toHaveLength(1));
    expect(uploads[0].get("local_only")).toBe("true");
    expect((uploads[0].get("file") as File).name).toBe("笔记.zip");
    await screen.findByText("已导入 1 个文件");
  });

  it("imports nested Markdown files, skips unrelated files and opens a safe native preview", async () => {
    const paths: string[] = [];
    const note = { material_id: "md_1", category: "notes", filename: "复习总结.MD", chapter_id: "c1",
      status: "ready", page_count: 1 };
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/materials") && init?.method === "POST") {
        paths.push(String((init.body as FormData).get("relative_path")));
        return jsonResponse({ task_id: "t1", status: "pending" }, 202);
      }
      if (url.endsWith("/tasks/t1")) return jsonResponse({ task_id: "t1", status: "done" });
      if (url.endsWith("/materials")) return jsonResponse({ materials: paths.length ? [note] : [] });
      if (url.endsWith("/chapters")) return jsonResponse({ chapters: paths.length
        ? [{ title: "第一章", order_no: 1, chapter_id: "c1" }] : [] });
      if (url.endsWith("/files/preview/md_1")) {
        return new Response("# 测试笔记\n\n|a|b|\n|---|---|\n|1|2|\n\n![外链](https://example.org/img)\n\n```html\n<b>code</b>\n```");
      }
      throw new Error(url);
    }));
    render(<Workspace subject={subject} offlineMode={false} llmSettings={llmSettings} />);
    const input = screen.getByTestId("upload-folder-input");
    expect(input).toHaveAttribute("webkitdirectory");
    const files = ["复习总结.MD", ".hidden.md", "other.exe"].map((name) => {
      const file = new File(["test"], name);
      return Object.defineProperty(file, "webkitRelativePath", { value: "课程/第一章/" + name });
    });
    fireEvent.change(input, { target: { files } });
    const preview = await screen.findByTestId("markdown-preview-pane");
    expect(paths).toEqual(["课程/第一章/复习总结.MD"]);
    expect(screen.getByTestId("chapter-node-c1")).toHaveTextContent("第一章");
    expect(screen.getByTestId("category-folder-notes")).toHaveTextContent("笔记 (1)");
    expect(await within(preview).findByRole("table")).toBeInTheDocument();
    expect(preview.querySelector("img")).toBeNull();
    expect(preview.querySelector("code")).toHaveTextContent("<b>code</b>");
    fireEvent.click(within(preview).getByText("源码"));
    expect(preview).toHaveTextContent("# 测试笔记");
  });
});
