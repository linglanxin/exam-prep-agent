import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  FileText,
  GitBranch,
  Maximize2,
  Network,
  Wand2,
  X,
} from "lucide-react";
import { MouseEvent as ReactMouseEvent, useMemo, useState } from "react";
import type { ChapterItem, MaterialItem } from "@/lib/types";

interface ChapterTreePanelProps {
  subjectName: string;
  chapters: ChapterItem[];
  materials: MaterialItem[];
  activeMaterialId: string | null;
  offlineMode: boolean;
  onInduceChapters: () => void;
  onSelectMaterial: (material: MaterialItem, forceReload?: boolean) => void;
  onContextMenuMaterial: (e: ReactMouseEvent, material: MaterialItem) => void;
}

interface ChapterTreeNode extends ChapterItem {
  children: ChapterTreeNode[];
  attachedMaterials: MaterialItem[];
}

function buildChapterHierarchy(chapters: ChapterItem[], materials: MaterialItem[]): ChapterTreeNode[] {
  const byChapterId = new Map<string, MaterialItem[]>();
  for (const m of materials) {
    if (!m.chapter_id) continue;
    const list = byChapterId.get(m.chapter_id) ?? [];
    list.push(m);
    byChapterId.set(m.chapter_id, list);
  }

  const nodeMap = new Map<string, ChapterTreeNode>();
  const ordered = [...chapters].sort((a, b) => a.order_no - b.order_no);
  for (const ch of ordered) {
    nodeMap.set(ch.chapter_id, {
      ...ch,
      children: [],
      attachedMaterials: byChapterId.get(ch.chapter_id) ?? [],
    });
  }

  const roots: ChapterTreeNode[] = [];
  for (const ch of ordered) {
    const node = nodeMap.get(ch.chapter_id)!;
    if (ch.parent_id && nodeMap.has(ch.parent_id) && ch.parent_id !== ch.chapter_id) {
      nodeMap.get(ch.parent_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

export function ChapterTreePanel({
  subjectName,
  chapters,
  materials,
  activeMaterialId,
  offlineMode,
  onInduceChapters,
  onSelectMaterial,
  onContextMenuMaterial,
}: ChapterTreePanelProps) {
  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>({});
  const [unassignedExpanded, setUnassignedExpanded] = useState(false);
  const [showGraphModal, setShowGraphModal] = useState(false);
  const [selectedGraphChapterId, setSelectedGraphChapterId] = useState<string | null>(null);

  const treeRoots = useMemo(() => buildChapterHierarchy(chapters, materials), [chapters, materials]);
  const unassignedMaterials = useMemo(() => {
    const validIds = new Set(chapters.map((c) => c.chapter_id));
    return materials.filter((m) => !m.chapter_id || !validIds.has(m.chapter_id));
  }, [chapters, materials]);

  function toggleChapterNode(chapterId: string) {
    setExpandedNodes((prev) => ({
      ...prev,
      [chapterId]: !prev[chapterId],
    }));
  }

  function renderBranchNode(node: ChapterTreeNode, depth: number) {
    const isExpanded = Boolean(expandedNodes[node.chapter_id]);
    const matCount = node.attachedMaterials.length;
    const hasSubItems = matCount > 0 || node.children.length > 0;

    return (
      <div key={node.chapter_id} className="relative pl-4">
        {/* Vertical trunk + horizontal branch tick */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-0 bottom-0 left-1.5 w-px bg-line-strong"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-3.5 left-1.5 h-px w-2.5 bg-line-strong"
        />

        <button
          type="button"
          data-testid={`chapter-node-${node.chapter_id}`}
          aria-expanded={isExpanded}
          onClick={() => toggleChapterNode(node.chapter_id)}
          className={`group flex w-full items-center justify-between gap-1.5 rounded-md border px-2 py-1.5 text-left text-xs transition ${
            isExpanded
              ? "border-clay-200 bg-paper text-ink-900 shadow-card"
              : "border-line bg-raised/75 text-ink-700 hover:border-clay-200 hover:bg-paper"
          }`}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            {isExpanded ? (
              <ChevronDown className="h-3 w-3 shrink-0 text-clay-500" />
            ) : (
              <ChevronRight className="h-3 w-3 shrink-0 text-ink-400" />
            )}
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                matCount > 0
                  ? "bg-clay-500 ring-2 ring-clay-100"
                  : isExpanded
                  ? "border-2 border-clay-400 bg-paper"
                  : "border-2 border-ink-300 bg-paper"
              }`}
            />
            <span className="shrink-0 rounded-sm bg-sunken px-1 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-ink-600">
              C{node.order_no}
            </span>
            <span className="truncate font-medium" title={node.title}>
              {node.title}
            </span>
          </div>
          <span
            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
              matCount > 0
                ? "border border-clay-200 bg-clay-50 font-semibold text-clay-700"
                : "bg-sunken text-ink-400"
            }`}
          >
            {matCount}
          </span>
        </button>

        {isExpanded && (
          <div
            data-testid={`chapter-node-children-${node.chapter_id}`}
            className="mt-1 ml-2 space-y-1 border-l-2 border-clay-100 pl-2.5 pb-1"
          >
            {node.children.map((child) => renderBranchNode(child, depth + 1))}

            {matCount > 0 ? (
              <ul className="space-y-1">
                {node.attachedMaterials.map((m) => {
                  const isActive = activeMaterialId === m.material_id;
                  return (
                    <li
                      key={m.material_id}
                      data-testid={`chapter-material-${node.chapter_id}-${m.material_id}`}
                      onClick={() => onSelectMaterial(m, false)}
                      onDoubleClick={() => onSelectMaterial(m, true)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        onContextMenuMaterial(e, m);
                      }}
                      className={`flex cursor-pointer select-none items-center justify-between gap-1.5 rounded border px-2 py-1 text-[11px] transition ${
                        isActive
                          ? "border-clay-300 border-l-2 border-l-clay-500 bg-clay-50 font-medium text-clay-800 shadow-card"
                          : "border-line-soft bg-paper/80 text-ink-700 hover:border-line-strong hover:bg-raised"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <FileText className={`h-3 w-3 shrink-0 ${isActive ? "text-clay-600" : "text-ink-400"}`} />
                        <span className="truncate" title={m.filename}>
                          {m.filename}
                        </span>
                      </span>
                      <span className="shrink-0 text-[10px] tabular-nums text-ink-400">{m.page_count} 页</span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              !hasSubItems && (
                <p className="rounded bg-sunken/70 px-2 py-1 text-[10px] text-ink-400">
                  暂无挂载资料（可在下方资料列表右键「挂载到章节」）
                </p>
              )
            )}
          </div>
        )}
      </div>
    );
  }

  const graphChapter = useMemo(() => {
    if (!chapters.length) return null;
    return (
      chapters.find((c) => c.chapter_id === selectedGraphChapterId) ??
      chapters[0]
    );
  }, [chapters, selectedGraphChapterId]);

  const graphChapterMaterials = useMemo(() => {
    if (!graphChapter) return [];
    return materials.filter((m) => m.chapter_id === graphChapter.chapter_id);
  }, [graphChapter, materials]);

  return (
    <div data-testid="chapter-visual-tree" className="space-y-2">
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          disabled={offlineMode}
          onClick={onInduceChapters}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-clay-700 transition hover:bg-clay-50 disabled:opacity-40"
        >
          <Wand2 className="h-3 w-3" /> 根据课件归纳章节
        </button>

        {chapters.length > 0 && (
          <button
            type="button"
            data-testid="open-chapter-mindmap-btn"
            onClick={() => {
              setSelectedGraphChapterId(chapters[0]?.chapter_id ?? null);
              setShowGraphModal(true);
            }}
            className="inline-flex items-center gap-1 rounded border border-line-strong bg-raised px-1.5 py-0.5 text-[11px] font-medium text-ink-600 shadow-card transition hover:border-clay-300 hover:text-clay-700"
          >
            <Network className="h-3 w-3" />
            图谱视图
            <Maximize2 className="h-2.5 w-2.5 opacity-60" />
          </button>
        )}
      </div>

      {chapters.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line-strong bg-paper/60 p-3 text-center text-[11px] text-ink-500">
          暂无章节节点，可点击上方「根据课件归纳章节」自动生成知识树。
        </div>
      ) : (
        <div className="space-y-1.5">
          {/* Course Root Node */}
          <div className="flex items-center justify-between rounded-lg border border-clay-200/80 bg-clay-50/75 px-2.5 py-1.5 text-xs">
            <div className="flex min-w-0 items-center gap-1.5 font-semibold text-ink-900">
              <GitBranch className="h-3.5 w-3.5 shrink-0 text-clay-600" />
              <span className="truncate">{subjectName}</span>
            </div>
            <span className="shrink-0 font-mono text-[10px] font-medium tabular-nums text-clay-700">
              {chapters.length} 节
            </span>
          </div>

          <div className="space-y-1.5">{treeRoots.map((root) => renderBranchNode(root, 0))}</div>

          {unassignedMaterials.length > 0 && (
            <div className="relative pl-4">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-0 bottom-0 left-1.5 w-px bg-line-strong"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-3.5 left-1.5 h-px w-2.5 bg-line-strong"
              />
              <button
                type="button"
                data-testid="chapter-node-unassigned"
                onClick={() => setUnassignedExpanded((v) => !v)}
                className="flex w-full items-center justify-between rounded-md border border-dashed border-line-strong bg-sunken/50 px-2 py-1 text-left text-[11px] text-ink-500 transition hover:bg-sunken hover:text-ink-800"
              >
                <span className="flex items-center gap-1.5">
                  {unassignedExpanded ? (
                    <ChevronDown className="h-3 w-3" />
                  ) : (
                    <ChevronRight className="h-3 w-3" />
                  )}
                  未分配章节资料
                </span>
                <span className="tabular-nums">{unassignedMaterials.length}</span>
              </button>
              {unassignedExpanded && (
                <ul className="mt-1 ml-2 space-y-1 border-l border-line-strong pl-2">
                  {unassignedMaterials.map((m) => (
                    <li
                      key={m.material_id}
                      onClick={() => onSelectMaterial(m, false)}
                      onDoubleClick={() => onSelectMaterial(m, true)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        onContextMenuMaterial(e, m);
                      }}
                      className="flex cursor-pointer items-center justify-between gap-1.5 rounded border border-line-soft bg-paper px-2 py-1 text-[11px] text-ink-700 transition hover:border-line-strong hover:bg-raised"
                    >
                      <span className="truncate">{m.filename}</span>
                      <span className="shrink-0 text-[10px] tabular-nums text-ink-400">{m.page_count} 页</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {/* Interactive Horizontal Mindmap Modal */}
      {showGraphModal && chapters.length > 0 && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="chapter-mindmap-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-6 backdrop-blur-[2px]"
        >
          <div className="flex max-h-[82vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-line bg-paper shadow-float">
            <div className="flex items-center justify-between border-b border-line bg-raised/70 px-6 py-4">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-md bg-clay-50 text-clay-600">
                  <Network className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="font-serif text-[18px] font-semibold leading-tight text-ink-900">
                    {subjectName} · 章节知识图谱
                  </h3>
                  <p className="text-xs text-ink-500">点击任意章节节点查看其附属资料并预览</p>
                </div>
              </div>
              <button
                type="button"
                aria-label="关闭图谱视图"
                onClick={() => setShowGraphModal(false)}
                className="icon-btn"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid flex-1 grid-cols-3 overflow-hidden">
              <div className="stage col-span-2 overflow-auto p-6">
                <div className="flex items-center gap-6">
                  {/* Root Node */}
                  <div className="flex shrink-0 items-center gap-2 rounded-lg border border-clay-600 bg-clay-500 px-4 py-3 font-serif text-[15px] font-semibold text-paper shadow-lift">
                    <BookOpen className="h-4 w-4" />
                    <span>{subjectName}</span>
                  </div>

                  {/* Connector + Chapter Nodes */}
                  <div className="relative flex-1 space-y-2.5 border-l-2 border-clay-200 pl-5">
                    {chapters
                      .slice()
                      .sort((a, b) => a.order_no - b.order_no)
                      .map((ch) => {
                        const count = materials.filter((m) => m.chapter_id === ch.chapter_id).length;
                        const active = graphChapter?.chapter_id === ch.chapter_id;
                        return (
                          <div key={ch.chapter_id} className="relative flex items-center">
                            <span
                              aria-hidden="true"
                              className="absolute -left-5 h-0.5 w-5 bg-clay-200"
                            />
                            <button
                              type="button"
                              onClick={() => setSelectedGraphChapterId(ch.chapter_id)}
                              className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-left text-xs transition ${
                                active
                                  ? "border-clay-400 bg-clay-50 font-semibold text-clay-900 shadow-card"
                                  : "border-line bg-paper text-ink-700 shadow-card hover:border-clay-300 hover:bg-raised"
                              }`}
                            >
                              <span className="truncate">
                                {ch.order_no}. {ch.title}
                              </span>
                              <span
                                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] tabular-nums ${
                                  count > 0
                                    ? "bg-clay-100/80 font-medium text-clay-800"
                                    : "bg-sunken text-ink-500"
                                }`}
                              >
                                {count} 份资料
                              </span>
                            </button>
                          </div>
                        );
                      })}
                  </div>
                </div>
              </div>

              {/* Right Attachment Inspector */}
              <div className="flex flex-col border-l border-line bg-paper p-5">
                <p className="font-serif text-[15px] font-semibold text-ink-900">
                  {graphChapter ? `${graphChapter.order_no}. ${graphChapter.title}` : "选择章节"}
                </p>
                <p className="mt-0.5 text-xs text-ink-500">
                  附属资料（{graphChapterMaterials.length}）
                </p>

                <div className="mt-3 flex-1 space-y-2 overflow-y-auto">
                  {graphChapterMaterials.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-line-strong bg-canvas/50 p-4 text-center text-xs text-ink-400">
                      该章节暂未挂载资料，可在工作台左栏右键文件选择「挂载到章节」。
                    </div>
                  ) : (
                    graphChapterMaterials.map((m) => (
                      <button
                        key={m.material_id}
                        type="button"
                        onClick={() => {
                          onSelectMaterial(m, false);
                          setShowGraphModal(false);
                        }}
                        className="card card-hover flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs text-ink-700 hover:border-clay-300 hover:bg-clay-50/40"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <FileText className="h-3.5 w-3.5 shrink-0 text-clay-600" />
                          <span className="truncate font-medium text-ink-800">{m.filename}</span>
                        </span>
                        <span className="shrink-0 text-[10px] tabular-nums text-ink-400">{m.page_count} 页</span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
