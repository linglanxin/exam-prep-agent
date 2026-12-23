import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PdfPreviewPane } from "@/components/PdfPreviewPane";
import { resetRuntimeConfigForTests, setAccessToken } from "@/lib/api";
import type { ChapterItem, LLMSettings, MaterialItem, QuizQuestion, SubjectItem } from "@/lib/types";
import { Quiz } from "@/pages/Quiz";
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

describe("Quiz Redesign, Enhanced PPT/PDF Viewer & Visual Collapsible Chapter Tree", () => {
  beforeEach(() => {
    resetRuntimeConfigForTests();
    localStorage.clear();
    vi.restoreAllMocks();
    setAccessToken("cloud-jwt-token");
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
      openMaterialRawFile: vi.fn().mockResolvedValue({ ok: true }),
    };
  });

  afterEach(() => {
    delete window.desktopBridge;
    vi.unstubAllGlobals();
  });

  it("1. PdfPreviewPane supports edge-click flipping, wheel flipping, Ctrl+wheel local zoom, PPT slide stage mode, and double-click page jump", async () => {
    const pptMaterial: MaterialItem = {
      material_id: "mat_ppt19",
      subject_id: "sub_ds",
      chapter_id: null,
      filename: "第3章_栈和队列.pptx",
      category: "slides",
      raw_rel_path: "subjects/sub_ds/raw/mat_ppt19.pptx",
      preview_rel_path: "subjects/sub_ds/previews/mat_ppt19.pdf",
      page_count: 19,
      status: "ready",
      created_at: "2026-12-01T00:00:00Z",
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/local/files/preview/mat_ppt19")) {
          return new Response(new Uint8Array([37, 80, 68, 70, 45]), {
            status: 200,
            headers: { "Content-Type": "application/pdf" },
          });
        }
        return jsonResponse({}, 404);
      })
    );

    const onPageChange = vi.fn();
    const { rerender } = render(
      <PdfPreviewPane material={pptMaterial} targetPage={1} onPageChange={onPageChange} />
    );

    // PPT auto-selects slide presentation stage mode and shows 1 / 19 at bottom pager
    await waitFor(() => expect(screen.getByTestId("pdf-view-mode-toggle")).toHaveTextContent("幻灯舞台"));
    expect(screen.getByTestId("pdf-page-jump-trigger")).toHaveTextContent("1 / 19");

    // Toggle to document mode & back
    fireEvent.click(screen.getByTestId("pdf-view-mode-toggle"));
    expect(screen.getByTestId("pdf-view-mode-toggle")).toHaveTextContent("文档视图");
    fireEvent.click(screen.getByTestId("pdf-view-mode-toggle"));
    expect(screen.getByTestId("pdf-view-mode-toggle")).toHaveTextContent("幻灯舞台");

    // (a) Right edge click -> page 2; Left edge click on page 5 -> page 4
    fireEvent.click(screen.getByTestId("pdf-edge-next"));
    expect(onPageChange).toHaveBeenLastCalledWith(2);

    rerender(<PdfPreviewPane material={pptMaterial} targetPage={5} onPageChange={onPageChange} />);
    fireEvent.click(screen.getByTestId("pdf-edge-prev"));
    expect(onPageChange).toHaveBeenLastCalledWith(4);

    // (b) Wheel down -> next page; Wheel up -> prev page
    const viewport = screen.getByTestId("pdf-scroll-viewport");
    fireEvent.wheel(viewport, { deltaY: 120 });
    expect(onPageChange).toHaveBeenLastCalledWith(6);

    // (c) Ctrl + wheel -> local zoom updates percentage (does not flip page)
    expect(screen.getByTestId("pdf-zoom-reset")).toHaveTextContent("100%");
    fireEvent.wheel(viewport, { deltaY: -120, ctrlKey: true });
    expect(screen.getByTestId("pdf-zoom-reset")).toHaveTextContent("115%");
    expect(viewport.className).toContain("cursor-grab");

    // Drag-to-pan while zoomed in updates viewport scroll offsets cleanly
    Object.defineProperty(viewport, "clientWidth", { value: 400, configurable: true });
    Object.defineProperty(viewport, "clientHeight", { value: 400, configurable: true });
    Object.defineProperty(viewport, "scrollWidth", { value: 900, configurable: true });
    Object.defineProperty(viewport, "scrollHeight", { value: 900, configurable: true });
    viewport.scrollLeft = 100;
    viewport.scrollTop = 100;

    fireEvent.mouseDown(viewport, { button: 0, clientX: 220, clientY: 220 });
    expect(viewport.getAttribute("data-panning")).toBe("true");
    fireEvent.mouseMove(window, { clientX: 160, clientY: 180 });
    expect(viewport.scrollLeft).toBe(160);
    expect(viewport.scrollTop).toBe(140);
    fireEvent.mouseUp(window);
    expect(viewport.getAttribute("data-panning")).toBe("false");

    // (e) Double-click bottom 5 / 19 indicator -> type 8 -> Enter -> jumps to page 8
    fireEvent.doubleClick(screen.getByTestId("pdf-page-jump-trigger"));
    const jumpInput = screen.getByTestId("pdf-page-jump-input");
    fireEvent.change(jumpInput, { target: { value: "8" } });
    fireEvent.keyDown(jumpInput, { key: "Enter" });
    fireEvent.submit(jumpInput.closest("form")!);
    expect(onPageChange).toHaveBeenLastCalledWith(8);
  });

  it("2. Workspace visual chapter tree reveals attached materials on node click and supports collapsible sidebar sections", async () => {
    const chapters: ChapterItem[] = [
      { chapter_id: "ch_1", title: "第1章 绪论", order_no: 1, parent_id: null },
      { chapter_id: "ch_2", title: "第2章 线性表", order_no: 2, parent_id: null },
    ];
    const materials: MaterialItem[] = [
      {
        material_id: "mat_ch2",
        subject_id: "sub_ds",
        chapter_id: "ch_2",
        filename: "2.1_顺序表与链表.pptx",
        category: "slides",
        raw_rel_path: "subjects/sub_ds/raw/mat_ch2.pptx",
        preview_rel_path: "subjects/sub_ds/previews/mat_ch2.pdf",
        page_count: 24,
        status: "ready",
        created_at: "2026-12-01T00:00:00Z",
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/local/subjects/sub_ds/chapters")) {
          return jsonResponse({ subject_id: "sub_ds", chapters });
        }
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

    // Visual chapter tree nodes rendered
    const ch2Node = await screen.findByTestId("chapter-node-ch_2");
    expect(ch2Node).toHaveTextContent("C2");
    expect(ch2Node).toHaveTextContent("第2章 线性表");
    expect(screen.queryByTestId("chapter-material-ch_2-mat_ch2")).not.toBeInTheDocument();

    // Click chapter node -> expands and displays attached material leaf
    fireEvent.click(ch2Node);
    const attachedLeaf = await screen.findByTestId("chapter-material-ch_2-mat_ch2");
    expect(attachedLeaf).toHaveTextContent("2.1_顺序表与链表.pptx");

    // Click attached material -> opens in middle preview pane
    fireEvent.click(attachedLeaf);
    expect(screen.getByTestId("pdf-preview-pane")).toHaveTextContent("2.1_顺序表与链表.pptx");

    // Mindmap modal opens when clicking 图谱视图
    fireEvent.click(screen.getByTestId("open-chapter-mindmap-btn"));
    expect(screen.getByTestId("chapter-mindmap-modal")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("关闭图谱视图"));
    expect(screen.queryByTestId("chapter-mindmap-modal")).not.toBeInTheDocument();

    // Collapsible buttons for 章节树 & 资料列表 hide/show their bodies
    fireEvent.click(screen.getByTestId("section-toggle-chapters"));
    expect(screen.queryByTestId("chapter-visual-tree")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("section-toggle-chapters"));
    expect(screen.getByTestId("chapter-visual-tree")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("section-toggle-materials"));
    expect(screen.queryByTestId("material-category-tree")).not.toBeInTheDocument();
  });

  it("3. Quiz redesign matches reference card UI, keeps dark text visible, removes blank/subjective inputs, and prefers uploaded answer over AI", async () => {
    const questions: QuizQuestion[] = [
      {
        question_id: "q1",
        subject_id: "sub_ds",
        chapter_id: "ch_1",
        question_type: "choice",
        stem_md: "下列排序算法中平均时间复杂度为 $O(n\\log n)$ 且不稳定的是（ ）\nA. 归并排序  B. 快速排序  C. 冒泡排序  D. 插入排序",
        options: ["A", "B", "C", "D"],
        figure_urls: [],
        knowledge_tags: ["数据结构", "内部排序", "时间复杂度"],
        answer_source: "uploaded",
        has_cached_answer: true,
        reference_answer_md: null,
        last_feedback_md: null,
        mastery_level: "unattempted",
      },
      {
        question_id: "q2",
        subject_id: "sub_ds",
        chapter_id: "ch_1",
        question_type: "fill_blank",
        stem_md: "具有 10 个顶点的无向完全图共有 ____ 条边。",
        options: [],
        figure_urls: [],
        knowledge_tags: ["图论基础"],
        answer_source: null,
        has_cached_answer: false,
        reference_answer_md: null,
        last_feedback_md: null,
        mastery_level: "unattempted",
      },
    ];

    const explainCalls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/local/subjects/sub_ds/chapters")) {
          return jsonResponse({
            subject_id: "sub_ds",
            chapters: [{ chapter_id: "ch_1", title: "第1章 排序", order_no: 1, parent_id: null }],
          });
        }
        if (url.includes("/local/subjects/sub_ds/questions")) {
          const reveal = url.includes("reveal_cached=true");
          return jsonResponse({
            questions: questions.map((q) => ({
              ...q,
              reference_answer_md: reveal && q.question_id === "q1" ? "原卷答案：B" : null,
            })),
          });
        }
        if (url.endsWith("/local/questions/q2/explain")) {
          explainCalls.push("q2");
          return jsonResponse({
            question_id: "q2",
            reference_answer_md: "AI 生成解析：无向完全图边数为 $\\frac{n(n-1)}{2} = 45$。",
            answer_source: "ai_generated",
            knowledge_tags: ["图论基础", "完全图"],
            sources: [{ref_id:"S1",material_id:"m1",filename:"示例课件",preview_page_no:5,chunk_id:"c1",snippet:"例子"}],
          });
        }
        return jsonResponse({}, 404);
      })
    );

    const onOpenSource=vi.fn();
    render(<Quiz subject={subject} offlineMode={false} onOpenSource={onOpenSource} />);

    // Single-question mode initially renders q1 with top-right knowledge tags and hides q2
    await screen.findByTestId("quiz-card-q1");
    expect(screen.queryByTestId("quiz-card-q2")).not.toBeInTheDocument();
    expect(screen.getByTestId("quiz-tags-q1")).toHaveTextContent("内部排序");

    // Switch reading theme to 护眼 (sepia) -> 夜间 (dark) and verify MarkdownMath inherits text color (not hardcoded dark slate-800)
    fireEvent.click(screen.getByTestId("quiz-theme-sepia"));
    expect(screen.getByTestId("quiz-workspace").className).toContain("bg-[#f4efe1]");
    fireEvent.click(screen.getByTestId("quiz-theme-dark"));
    expect(screen.getByTestId("quiz-workspace").className).toContain("bg-[#11151d]");
    const markdownEls = screen.getByTestId("quiz-workspace").querySelectorAll(".markdown-body");
    expect(markdownEls.length).toBeGreaterThan(0);
    markdownEls.forEach((el) => {
      expect(el.className).toContain("text-inherit");
      expect(el.className).not.toContain("text-slate-800");
    });

    // Click option B and bookmark q1
    fireEvent.click(screen.getByTestId("quiz-option-q1-B"));
    fireEvent.click(screen.getByTestId("quiz-bookmark-q1"));
    expect(screen.getByTestId("quiz-bookmark-q1")).toHaveTextContent("已收藏");

    // Reveal q1 answer -> shows uploaded answer WITHOUT calling /explain
    fireEvent.click(screen.getByTestId("reveal-cached-q1"));
    const q1AnswerBox = await screen.findByTestId("cached-answer-q1");
    expect(q1AnswerBox).toHaveTextContent("原卷自带答案");
    expect(q1AnswerBox).toHaveTextContent("原卷答案：B");
    expect(explainCalls).toEqual([]);

    // Switch to 整卷速刷 (list mode) -> fill_blank q2 renders NO text answer input and NO submit-for-grading button
    fireEvent.click(screen.getByTestId("quiz-mode-list"));
    expect(screen.getByTestId("quiz-card-q1")).toBeInTheDocument();
    expect(screen.getByTestId("quiz-card-q2")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/输入你的解答/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("quiz-submit-q2")).not.toBeInTheDocument();

    // Clicking 查看答案与解析 on q2 (no uploaded answer) invokes POST /explain and renders AI explanation
    fireEvent.click(screen.getByTestId("reveal-cached-q2"));
    const q2AnswerBox = await screen.findByTestId("cached-answer-q2");
    expect(q2AnswerBox).toHaveTextContent("AI 生成解析");
    fireEvent.click(screen.getByRole("button",{name:"打开 示例课件 第 5 页"}));
    expect(onOpenSource).toHaveBeenCalledWith(expect.objectContaining({material_id:"m1",preview_page_no:5}));
    expect(explainCalls).toEqual(["q2"]);

    // Filter by bookmarked -> only q1 stays visible
    fireEvent.click(screen.getByTestId("quiz-filter-bookmarked"));
    expect(screen.getByTestId("quiz-card-q1")).toBeInTheDocument();
    expect(screen.queryByTestId("quiz-card-q2")).not.toBeInTheDocument();
  });
});
