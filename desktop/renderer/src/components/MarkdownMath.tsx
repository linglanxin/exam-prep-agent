import DOMPurify from "dompurify";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkMath from "remark-math";
import type { CitationSource } from "@/lib/types";

interface MarkdownMathProps {
  content: string;
  sources?: CitationSource[];
  onCitationClick?: (source: CitationSource) => void;
  className?: string;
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
  onCitationClick,
  className = "",
  inline = false,
}: MarkdownMathProps) {
  const sourceById = new Map(sources.map((s) => [s.ref_id, s]));
  const safeContent = injectStructuredCitations(sanitizeRawMarkdown(content), sources);
  const Wrapper = inline ? "span" : "div";

  return (
    <Wrapper
      className={`markdown-body ${inline ? "markdown-inline inline" : "text-sm"} text-inherit ${className}`.trim()}
    >
      <ReactMarkdown
        remarkPlugins={[remarkMath]}
        rehypePlugins={[rehypeKatex, [rehypeSanitize, katexSanitizeSchema]]}
        components={{
          ...(inline ? { p: ({ children }) => <span>{children}</span> } : {}),
          a: ({ href, children }) => {
            if (href && href.startsWith("#cite-")) {
              const refId = href.slice("#cite-".length);
              const source = sourceById.get(refId);
              if (source) {
                return (
                  <button
                    type="button"
                    data-testid={`citation-${source.ref_id}`}
                    title={`${source.filename} 第 ${source.preview_page_no} 页`}
                    onClick={() => onCitationClick?.(source)}
                    className="mx-0.5 inline-flex items-center rounded bg-indigo-50 px-1.5 py-0.5 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200 transition hover:bg-indigo-100"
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
                  className="font-medium text-indigo-600 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-800"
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
