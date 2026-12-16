import DOMPurify from "dompurify";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import type { CitationSource } from "@/lib/types";

interface MarkdownMathProps {
  content: string;
  sources?: CitationSource[];
  activeRefId?: string | null;
  onCitationClick?: (source: CitationSource) => void;
  className?: string;
  documentMode?: boolean;
  onWiki?: (offset:number)=>void;
  inline?: boolean;
}

const katexSanitizeSchema = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames || []),
    "math",
    "semantics",
    "mrow",
    "mi",
    "mo",
    "mn",
    "msup",
    "msub",
    "msubsup",
    "mfrac",
    "msqrt",
    "mroot",
    "mtable",
    "mtr",
    "mtd",
    "mtext",
    "mspace",
    "annotation",
    "span",
  ],
  attributes: {
    ...defaultSchema.attributes,
    "*": [...(defaultSchema.attributes?.["*"] || []), "className", "style", "ariaHidden"],
    a: ["href", "title", "target", "rel"],
  },
};

function sanitizeRawMarkdown(raw: string): string {
  // Strip any raw HTML tags / scripts / inline event handlers before Markdown+KaTeX parsing.
  return DOMPurify.sanitize(raw, {
    ALLOWED_TAGS: [],
    ALLOWED_ATTR: [],
  });
}

function injectStructuredCitations(text: string, sources: CitationSource[]): string {
  if (!sources.length) {
    return text;
  }
  const refSet = new Set(sources.map((s) => s.ref_id));
  return text.replace(/\[(S\d+)\]/g, (full, refId: string) => {
    if (!refSet.has(refId)) {
      return full;
    }
    return `[${refId}](#cite-${refId})`;
  });
}

export function MarkdownMath({
  content,
  sources = [],
  activeRefId = null,
  onCitationClick,
  className = "",
  documentMode = false,
  onWiki,
  inline = false,
}: MarkdownMathProps) {
  const sourceById = new Map(sources.map((s) => [s.ref_id, s]));
  // Parse documents as Markdown first so literal HTML inside code fences survives.
  const safeContent = documentMode ? content : injectStructuredCitations(sanitizeRawMarkdown(content), sources);
  const Wrapper = inline ? "span" : "div";

  return (
    <Wrapper
      className={`markdown-body ${inline ? "markdown-inline inline" : ""} text-inherit ${className}`.trim()}
    >
      <ReactMarkdown
        skipHtml={documentMode}
        remarkPlugins={documentMode ? [remarkGfm, remarkMath] : [remarkMath]}
        rehypePlugins={[rehypeKatex, [rehypeSanitize, katexSanitizeSchema]]}
        components={{
          // Never fetch a tracking image or a local relative path from an imported note.
          ...(documentMode ? { img: ({ alt }: { alt?: string }) => <span>[图片 · {alt || "未加载"}]</span> } : {}),
          ...(inline ? { p: ({ children }) => <span>{children}</span> } : {}),
          a: ({ href, children }) => {
            if (documentMode && onWiki && href && /^#wiki-[0-9]+$/.test(href)) {
              const offset = Number(href.slice(6));
              return <button data-wiki={offset} className="font-semibold text-clay-700 underline decoration-dotted underline-offset-4"
                onClick={()=>onWiki(offset)}>{children}</button>;
            }
            if (href && href.startsWith("#cite-")) {
              const refId = href.slice("#cite-".length);
              const source = sourceById.get(refId);
              if (source) {
                const isActive = activeRefId === source.ref_id;
                return (
                  <button
                    type="button"
                    data-testid={`citation-${source.ref_id}`}
                    title={`${source.filename} 第 ${source.preview_page_no} 页`}
                    onClick={() => onCitationClick?.(source)}
                    className={`cite whitespace-nowrap ${isActive ? "cite-active" : ""}`}
                  >
                    [{source.ref_id}] P{source.preview_page_no}
                  </button>
                );
              }
            }
            if (href && /^https?:\/\//i.test(href)) {
              return (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-clay-600 underline decoration-clay-200 underline-offset-2 transition hover:text-clay-700 hover:decoration-clay-500"
                >
                  {children}
                </a>
              );
            }
            return <span>{children}</span>;
          },
        }}
      >
        {safeContent}
      </ReactMarkdown>
    </Wrapper>
  );
}
