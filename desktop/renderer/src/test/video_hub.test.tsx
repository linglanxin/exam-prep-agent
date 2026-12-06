import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRuntimeConfigForTests, setAccessToken } from "@/lib/api";
import type { QuizQuestion, SubjectItem } from "@/lib/types";
import { Quiz } from "@/pages/Quiz";
import { VideoHub } from "@/pages/VideoHub";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const mathSubject: SubjectItem = {
  subject_id: "sub_math",
  name: "高等数学",
  book_title: "高等数学（同济版）",
  isbn: null,
};

describe("Bilibili 3-Section Free Video Hub & Quiz Tag Integration", () => {
  let openExternalMock = vi.fn().mockResolvedValue({ ok: true });

  beforeEach(() => {
    resetRuntimeConfigForTests();
    localStorage.clear();
    vi.restoreAllMocks();
    openExternalMock = vi.fn().mockResolvedValue({ ok: true });
    setAccessToken("cloud-jwt-token");
    window.desktopBridge = {
      getRuntimeConfig: vi.fn().mockResolvedValue({
        localApiToken: "test-local-token-32bytes",
        localAgentUrl: "http://127.0.0.1:18765",
        cloudHelperUrl: "http://127.0.0.1:8080",
      }),
      saveSession: vi.fn().mockResolvedValue({ ok: true }),
      loadCachedSession: vi.fn().mockResolvedValue(null),
      clearSession: vi.fn().mockResolvedValue({ ok: true }),
      openExternalUrl: openExternalMock,
    };
  });

  afterEach(() => {
    delete window.desktopBridge;
    vi.unstubAllGlobals();
  });

  it("1. VideoHub renders 3 sections, shows Plan B live videos, and degrades cleanly to Plan A fallback", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/local/subjects/sub_math/videos/overview")) {
          return jsonResponse({
            subject_id: "sub_math",
            subject_name: "高等数学",
            matched_profile_key: "advanced_math",
            matched_profile_name: "高等数学",
            recommended_ups: [
              { name: "宋浩老师官方", style: "板书细致", badge: "系统全程" },
              { name: "猴博士", style: "考前不挂科", badge: "期末突击" },
            ],
            sections: {
              full_course: {
                title: "第一板块：课程全部内容精讲",
                description: "系统全程课",
                presets: [
                  {
                    label: "宋浩《高等数学》全套精讲（同济版）",
                    query: "宋浩 高等数学 全套",
                    preferred_up: "宋浩老师官方",
                    search_url: "https://search.bilibili.com/video?keyword=%E5%AE%8B%E6%B5%A9",
                  },
                ],
              },
              exam_sprint: {
                title: "第二板块：期末突击速成",
                description: "考前突击",
                presets: [
                  {
                    label: "猴博士高数（4小时不挂科系列）",
                    query: "猴博士 高数 4小时不挂科",
                    preferred_up: "猴博士",
                    search_url: "https://search.bilibili.com/video?keyword=%E7%8C%B4%E5%8D%9A%E5%A3%AB",
                  },
                ],
              },
              micro_topics: {
                title: "第三板块：具体小考点精炼",
                description: "精准突破小考点",
                topics: [
                  {
                    topic: "无穷小量的比较",
                    source: "builtin",
                    search_url: "https://search.bilibili.com/video?keyword=%E6%97%A0%E7%A9%B7%E5%B0%8F%E9%87%8F",
                  },
                ],
              },
            },
          });
        }
        if (url.endsWith("/local/subjects/sub_math/videos/search")) {
          const body = JSON.parse(String(init?.body || "{}"));
          if (body.section === "exam_sprint") {
            return jsonResponse({
              subject_id: "sub_math",
              section: "exam_sprint",
              topic: "猴博士高数",
              query: "猴博士 高数 4小时不挂科",
              mode: "plan_a_fallback",
              cached: false,
              search_url: "https://search.bilibili.com/video?keyword=%E7%8C%B4%E5%8D%9A%E5%A3%AB",
              fallback_reason: "B 站接口触发风控限流 (HTTP 412)，已自动退回方案 A 关键词直达搜索",
              videos: [
                {
                  bvid: "",
                  title: "猴博士高数（4小时不挂科系列）",
                  url: "https://search.bilibili.com/video?keyword=%E7%8C%B4%E5%8D%9A%E5%A3%AB",
                  author: "猴博士",
                  duration: "搜索页直达",
                  play: 0,
                  description: "",
                  is_free: true,
                  is_search_link: true,
                  reason: "方案 A 搜索直达",
                },
              ],
            });
          }
          return jsonResponse({
            subject_id: "sub_math",
            section: body.section,
            topic: body.topic || "宋浩高数",
            query: body.query || body.topic || "宋浩 高等数学 全套",
            mode: "plan_b_live",
            cached: false,
            search_url: "https://search.bilibili.com/video?keyword=%E5%AE%8B%E6%B5%A9",
            fallback_reason: null,
            videos: [
              {
                bvid: "BV1Eb411u7Fw",
                title: "《高等数学》同济版 全程教学视频（宋浩老师）",
                url: "https://www.bilibili.com/video/BV1Eb411u7Fw",
                author: "宋浩老师官方",
                duration: "120:00:00",
                play: 95000000,
                description: "全套免费板书课程",
                is_free: true,
                is_search_link: false,
                reason: "知名口碑 UP 主免费课程",
              },
            ],
          });
        }
        return jsonResponse({}, 404);
      })
    );

    render(<VideoHub subject={mathSubject} offlineMode={false} />);

    // Renders all 3 section tabs & Plan B result card
    expect(await screen.findByTestId("video-tab-full_course")).toBeInTheDocument();
    expect(screen.getByTestId("video-tab-exam_sprint")).toBeInTheDocument();
    expect(screen.getByTestId("video-tab-micro_topic")).toBeInTheDocument();

    const planBBanner = await screen.findByTestId("video-plan-b-banner");
    expect(planBBanner).toHaveTextContent("方案 B");
    expect(screen.getByTestId("video-result-list")).toHaveTextContent("宋浩老师官方");

    fireEvent.click(screen.getByTestId("open-bilibili-video-0"));
    expect(openExternalMock).toHaveBeenCalledWith("https://www.bilibili.com/video/BV1Eb411u7Fw");

    // Switch to Section 2 (期末突击) which simulates HTTP 412 -> falls back cleanly to Plan A
    fireEvent.click(screen.getByTestId("video-tab-exam_sprint"));
    const planABanner = await screen.findByTestId("video-plan-a-banner");
    expect(planABanner).toHaveTextContent("412");
    expect(screen.getByTestId("open-bilibili-video-0")).toHaveTextContent("打开 B 站搜索结果");

    // Switch to Section 3 (具体小考点) and click 无穷小量的比较
    fireEvent.click(screen.getByTestId("video-tab-micro_topic"));
    const microChip = await screen.findByTestId("video-micro-topic-无穷小量的比较");
    fireEvent.click(microChip);
    await waitFor(() => expect(screen.getByTestId("video-plan-b-banner")).toHaveTextContent("无穷小量的比较"));
  });

  it("2. Clicking a knowledge tag pill in Quiz triggers Bilibili video lookup for that knowledge point", async () => {
    const questions: QuizQuestion[] = [
      {
        question_id: "q_lim1",
        subject_id: "sub_math",
        chapter_id: null,
        question_type: "choice",
        stem_md: "求极限 $\\lim_{x\\to 0}\\frac{x-\\arctan x}{x^k}$",
        options: ["A", "B", "C", "D"],
        figure_urls: [],
        knowledge_tags: ["高等数学", "无穷小量的比较"],
        has_cached_answer: true,
        reference_answer_md: null,
        last_feedback_md: null,
        mastery_level: "unattempted",
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/local/subjects/sub_math/chapters")) {
          return jsonResponse({ subject_id: "sub_math", chapters: [] });
        }
        if (url.includes("/local/subjects/sub_math/questions")) {
          return jsonResponse({ questions });
        }
        return jsonResponse({}, 404);
      })
    );

    const onOpenVideoTopic = vi.fn();
    render(<Quiz subject={mathSubject} offlineMode={false} onOpenVideoTopic={onOpenVideoTopic} />);

    const tagBtn = await screen.findByTestId("quiz-tag-video-q_lim1-1");
    expect(tagBtn).toHaveTextContent("无穷小量的比较");
    fireEvent.click(tagBtn);
    expect(onOpenVideoTopic).toHaveBeenCalledWith("无穷小量的比较");
  });
});
