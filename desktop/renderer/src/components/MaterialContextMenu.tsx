import { Check, ChevronRight, ExternalLink, Eye, FolderEdit, GitBranch, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ChapterItem, MaterialCategory, MaterialItem } from "@/lib/types";

export const ORDERED_CATEGORIES: { value: MaterialCategory; label: string }[] = [
  { value: "textbook", label: "教材" },
  { value: "slides", label: "课件" },
  { value: "exam_paper", label: "试卷" },
  { value: "examples", label: "例题" },
  { value: "syllabus", label: "考纲" },
];

export function normalizeDisplayCategory(cat: MaterialCategory): MaterialCategory {
  return cat === "notes" ? "syllabus" : cat;
}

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
  onRegeneratePreview: (material: MaterialItem) => void;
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

  const menuWidth = 200;
  const menuHeight = 220;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const left = Math.max(8, Math.min(x, vw - menuWidth - 8));
  const top = Math.max(8, Math.min(y, vh - menuHeight - 8));
  const flipSubmenuLeft = left + menuWidth + 140 > vw;
  const currentCat = normalizeDisplayCategory(material.category);

  return (
    <div
      ref={menuRef}
      role="menu"
      data-testid="material-context-menu"
      style={{ left, top }}
      className="fixed z-50 w-[200px] rounded-lg border border-slate-200 bg-white py-1 text-xs text-slate-700 shadow-lg"
    >
      <button
        type="button"
        role="menuitem"
        data-testid="ctx-preview"
        onClick={() => {
          onPreview(material);
          onClose();
        }}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
      >
        <Eye className="h-3.5 w-3.5 text-slate-500" />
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
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
      >
        <ExternalLink className="h-3.5 w-3.5 text-slate-500" />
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
          className="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-slate-100"
        >
          <span className="inline-flex items-center gap-2">
            <FolderEdit className="h-3.5 w-3.5 text-slate-500" />
            修改分类
          </span>
          <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
        </button>

        {submenuOpen && (
          <div
            role="menu"
            data-testid="ctx-category-submenu"
            className={`absolute top-0 z-50 w-32 rounded-lg border border-slate-200 bg-white py-1 shadow-lg ${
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
                  className={`flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-indigo-50 ${
                    active ? "font-semibold text-indigo-700" : "text-slate-700"
                  }`}
                >
                  <span>{opt.label}</span>
                  {active && <Check className="h-3.5 w-3.5 text-indigo-600" />}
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
            className="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-slate-100"
          >
            <span className="inline-flex items-center gap-2">
              <GitBranch className="h-3.5 w-3.5 text-slate-500" />
              挂载到章节
            </span>
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
          </button>

          {chapterSubmenuOpen && (
            <div
              role="menu"
              data-testid="ctx-chapter-submenu"
              className={`absolute top-0 z-50 max-h-56 w-44 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg ${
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
                    className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-indigo-50 ${
                      active ? "font-semibold text-indigo-700" : "text-slate-700"
                    }`}
                  >
                    <span className="truncate">{ch.title}</span>
                    {active && <Check className="h-3.5 w-3.5 shrink-0 text-indigo-600" />}
                  </button>
                );
              })}
              <div className="my-1 border-t border-slate-100" />
              <button
                type="button"
                role="menuitem"
                data-testid="ctx-chapter-opt-none"
                onClick={() => {
                  onChangeChapter(material, null);
                  onClose();
                }}
                className="flex w-full items-center justify-between px-3 py-1.5 text-left text-slate-500 hover:bg-slate-50"
              >
                <span>取消章节关联</span>
                {!material.chapter_id && <Check className="h-3.5 w-3.5 text-slate-500" />}
              </button>
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        role="menuitem"
        data-testid="ctx-regenerate-preview"
        onClick={() => {
          onRegeneratePreview(material);
          onClose();
        }}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
      >
        <RefreshCw className="h-3.5 w-3.5 text-slate-500" />
        重新生成预览 PDF
      </button>

      <div className="my-1 border-t border-slate-200" />

      <button
        type="button"
        role="menuitem"
        data-testid="ctx-delete"
        onClick={() => {
          onRequestDelete(material);
          onClose();
        }}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left font-medium text-red-600 hover:bg-red-50"
      >
        <Trash2 className="h-3.5 w-3.5 text-red-600" />
        删除文件
      </button>
    </div>
  );
}
