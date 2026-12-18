import { isMarkdown } from "@/lib/materialFiles";
import { Check, ChevronRight, ExternalLink, Eye, FolderEdit, GitBranch, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ChapterItem, MaterialCategory, MaterialItem } from "@/lib/types";

export const ORDERED_CATEGORIES: { value: MaterialCategory; label: string }[] = [
  { value: "textbook", label: "教材" },
  { value: "slides", label: "课件" },
  { value: "exam_paper", label: "试卷" },
  { value: "examples", label: "例题" },
  { value: "notes", label: "笔记" },
  { value: "syllabus", label: "考纲" },
];

interface MaterialContextMenuProps {
  material: MaterialItem;
  chapters?: ChapterItem[];
  x: number;
  y: number;
  onClose: () => void;
  onPreview: (material: MaterialItem) => void;
  onOpenRaw: (material: MaterialItem) => void;
  onChangeCategory: (material: MaterialItem, category: MaterialCategory) => void;
  onChangeChapter?: (material: MaterialItem, chapterId: string | null) => void;
  onRegeneratePreview?: (material: MaterialItem) => void;
  onRequestDelete: (material: MaterialItem) => void;
}

export function MaterialContextMenu({
  material,
  chapters = [],
  x,
  y,
  onClose,
  onPreview,
  onOpenRaw,
  onChangeCategory,
  onChangeChapter,
  onRegeneratePreview,
  onRequestDelete,
}: MaterialContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [submenuOpen, setSubmenuOpen] = useState(false);
  const [chapterSubmenuOpen, setChapterSubmenuOpen] = useState(false);

  useEffect(() => {
    const handleMouseDown = (ev: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(ev.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        onClose();
      }
    };
    const handleScroll = () => onClose();

    window.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      window.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [onClose]);

  const menuWidth = 208;
  const menuHeight = 232;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const left = Math.max(8, Math.min(x, vw - menuWidth - 8));
  const top = Math.max(8, Math.min(y, vh - menuHeight - 8));
  const flipSubmenuLeft = left + menuWidth + 144 > vw;
  const currentCat = material.category;

  return (
    <div
      ref={menuRef}
      role="menu"
      data-testid="material-context-menu"
      style={{ left, top }}
      className="card fixed z-50 w-[208px] py-1 text-[13px] text-ink-800 shadow-float"
    >
      <button
        type="button"
        role="menuitem"
        data-testid="ctx-preview"
        onClick={() => {
          onPreview(material);
          onClose();
        }}
        className="flex h-8 w-full items-center gap-2 px-3 text-left text-ink-700 transition hover:bg-sunken hover:text-ink-900"
      >
        <Eye className="h-3.5 w-3.5 text-ink-400" />
        在中间栏预览
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="ctx-open-raw"
        onClick={() => {
          onOpenRaw(material);
          onClose();
        }}
        className="flex h-8 w-full items-center gap-2 px-3 text-left text-ink-700 transition hover:bg-sunken hover:text-ink-900"
      >
        <ExternalLink className="h-3.5 w-3.5 text-ink-400" />
        用系统默认程序打开原件
      </button>

      <div
        className="relative"
        onMouseEnter={() => {
          setSubmenuOpen(true);
          setChapterSubmenuOpen(false);
        }}
        onMouseLeave={() => setSubmenuOpen(false)}
      >
        <button
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={submenuOpen}
          data-testid="ctx-category-trigger"
          onClick={() => {
            setSubmenuOpen((prev) => !prev);
            setChapterSubmenuOpen(false);
          }}
          className="flex h-8 w-full items-center justify-between px-3 text-left text-ink-700 transition hover:bg-sunken hover:text-ink-900"
        >
          <span className="inline-flex items-center gap-2">
            <FolderEdit className="h-3.5 w-3.5 text-ink-400" />
            修改分类
          </span>
          <ChevronRight className="h-3.5 w-3.5 text-ink-400" />
        </button>

        {submenuOpen && (
          <div
            role="menu"
            data-testid="ctx-category-submenu"
            className={`card absolute top-0 z-50 w-36 py-1 shadow-float ${
              flipSubmenuLeft ? "right-full mr-1" : "left-full ml-1"
            }`}
          >
            {ORDERED_CATEGORIES.map((opt) => {
              const active = currentCat === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="menuitem"
                  data-testid={`ctx-category-opt-${opt.value}`}
                  onClick={() => {
                    onChangeCategory(material, opt.value);
                    onClose();
                  }}
                  className={`flex h-8 w-full items-center justify-between px-3 text-left transition hover:bg-clay-50 ${
                    active ? "bg-clay-50/70 font-semibold text-clay-700" : "text-ink-700"
                  }`}
                >
                  <span>{opt.label}</span>
                  {active && <Check className="h-3.5 w-3.5 text-clay-600" />}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {chapters.length > 0 && onChangeChapter && (
        <div
          className="relative"
          onMouseEnter={() => {
            setChapterSubmenuOpen(true);
            setSubmenuOpen(false);
          }}
          onMouseLeave={() => setChapterSubmenuOpen(false)}
        >
          <button
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={chapterSubmenuOpen}
            data-testid="ctx-chapter-trigger"
            onClick={() => {
              setChapterSubmenuOpen((prev) => !prev);
              setSubmenuOpen(false);
            }}
            className="flex h-8 w-full items-center justify-between px-3 text-left text-ink-700 transition hover:bg-sunken hover:text-ink-900"
          >
            <span className="inline-flex items-center gap-2">
              <GitBranch className="h-3.5 w-3.5 text-ink-400" />
              挂载到章节
            </span>
            <ChevronRight className="h-3.5 w-3.5 text-ink-400" />
          </button>

          {chapterSubmenuOpen && (
            <div
              role="menu"
              data-testid="ctx-chapter-submenu"
              className={`card absolute top-0 z-50 max-h-56 w-48 overflow-y-auto py-1 shadow-float ${
                flipSubmenuLeft ? "right-full mr-1" : "left-full ml-1"
              }`}
            >
              {chapters.map((ch) => {
                const active = material.chapter_id === ch.chapter_id;
                return (
                  <button
                    key={ch.chapter_id}
                    type="button"
                    role="menuitem"
                    data-testid={`ctx-chapter-opt-${ch.chapter_id}`}
                    onClick={() => {
                      onChangeChapter(material, ch.chapter_id);
                      onClose();
                    }}
                    className={`flex h-8 w-full items-center justify-between gap-2 px-3 text-left transition hover:bg-clay-50 ${
                      active ? "bg-clay-50/70 font-semibold text-clay-700" : "text-ink-700"
                    }`}
                  >
                    <span className="truncate">{ch.title}</span>
                    {active && <Check className="h-3.5 w-3.5 shrink-0 text-clay-600" />}
                  </button>
                );
              })}
              <div className="my-1 border-t border-line-soft" />
              <button
                type="button"
                role="menuitem"
                data-testid="ctx-chapter-opt-none"
                onClick={() => {
                  onChangeChapter(material, null);
                  onClose();
                }}
                className="flex h-8 w-full items-center justify-between px-3 text-left text-ink-500 transition hover:bg-sunken hover:text-ink-800"
              >
                <span>取消章节关联</span>
                {!material.chapter_id && <Check className="h-3.5 w-3.5 text-ink-500" />}
              </button>
            </div>
          )}
        </div>
      )}

      {!isMarkdown(material.filename) && (
        <button
          type="button"
          role="menuitem"
          disabled={!onRegeneratePreview}
          data-testid="ctx-regenerate-preview"
          onClick={() => {
            onRegeneratePreview?.(material);
            onClose();
          }}
          className="flex h-8 w-full items-center gap-2 px-3 text-left text-ink-700 transition hover:bg-sunken hover:text-ink-900"
        >
          <RefreshCw className="h-3.5 w-3.5 text-ink-400" />
          重新生成预览 PDF
        </button>
      )}

      <div className="my-1 border-t border-line" />

      <button
        type="button"
        role="menuitem"
        data-testid="ctx-delete"
        onClick={() => {
          onRequestDelete(material);
          onClose();
        }}
        className="flex h-8 w-full items-center gap-2 px-3 text-left font-medium text-cinnabar-600 transition hover:bg-cinnabar-50"
      >
        <Trash2 className="h-3.5 w-3.5 text-cinnabar-500" />
        移入回收站
      </button>
    </div>
  );
}
