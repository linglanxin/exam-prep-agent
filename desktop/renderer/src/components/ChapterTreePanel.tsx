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
          className="pointer-events-none absolute top-0 bottom-0 left-1.5 w-px bg-slate-200"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-3.5 left-1.5 h-px w-2.5 bg-slate-200"
        />

        <button
          type="button"
          data-testid={`chapter-node-${node.chapter_id}`}
          aria-expanded={isExpanded}
          onClick={() => toggleChapterNode(node.chapter_id)}
          className={`group flex w-full items-center justify-between gap-1.5 rounded-md border px-2 py-1.5 text-left text-xs transition ${
            isExpanded
              ? "border-indigo-200 bg-indigo-50/70 text-indigo-900"
              : "border-slate-200/80 bg-white text-slate-700 hover:border-indigo-200 hover:bg-slate-50"
          }`}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            {isExpanded ? (
              <ChevronDown className="h-3 w-3 shrink-0 text-indigo-500" />
            ) : (
              <ChevronRight className="h-3 w-3 shrink-0 text-slate-400" />
            )}
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                matCount > 0
                  ? "bg-indigo-500 ring-2 ring-indigo-100"
                  : isExpanded
                  ? "border-2 border-indigo-400 bg-white"
                  : "border-2 border-slate-300 bg-white"
              }`}
            />
            <span className="shrink-0 rounded bg-slate-100 px-1 py-0.5 text-[10px] font-semibold tabular-nums text-slate-500">
              C{node.order_no}
            </span>
            <span className="truncate font-medium" title={node.title}>
              {node.title}
            </span>
          </div>
          <span
            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
              matCount > 0 ? "bg-indigo-100 font-semibold text-indigo-700" : "bg-slate-100 text-slate-400"
            }`}
          >
            {matCount}
          </span>
        </button>

        {isExpanded && (
          <div
            data-testid={`chapter-node-children-${node.chapter_id}`}
            className="mt-1 ml-2 space-y-1 border-l-2 border-indigo-100 pl-2.5 pb-1"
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
                      className={`flex cursor-pointer items-center justify-between gap-1.5 rounded border px-2 py-1 text-[11px] transition select-none ${
                        isActive
                          ? "border-indigo-300 bg-indigo-50 font-medium text-indigo-800"
                          : "border-slate-100 bg-slate-50/70 text-slate-700 hover:border-slate-200 hover:bg-white"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <FileText className="h-3 w-3 shrink-0 text-indigo-500" />
                        <span className="truncate" title={m.filename}>
                          {m.filename}
                        </span>
                      </span>
                      <span className="shrink-0 text-[10px] tabular-nums text-slate-400">{m.page_count} 页</span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              !hasSubItems && (
                <p className="rounded bg-slate-50 px-2 py-1 text-[10px] text-slate-400">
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
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-40"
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
            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:border-indigo-200 hover:text-indigo-700"
          >
            <Network className="h-3 w-3" />
            图谱视图
            <Maximize2 className="h-2.5 w-2.5 opacity-60" />
          </button>
        )}
      </div>

      {chapters.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 p-3 text-center text-[11px] text-slate-500">
          暂无章节节点，可点击上方「根据课件归纳章节」自动生成知识树。
        </div>
      ) : (
        <div className="space-y-1.5">
          {/* Course Root Node */}
          <div className="flex items-center justify-between rounded-lg border border-indigo-200/80 bg-indigo-50/50 px-2.5 py-1.5 text-xs">
            <div className="flex min-w-0 items-center gap-1.5 font-semibold text-indigo-900">
              <GitBranch className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
              <span className="truncate">{subjectName}</span>
            </div>
            <span className="shrink-0 text-[10px] font-medium tabular-nums text-indigo-600">
              {chapters.length} 节
            </span>
          </div>

          <div className="space-y-1.5">{treeRoots.map((root) => renderBranchNode(root, 0))}</div>

          {unassignedMaterials.length > 0 && (
            <div className="relative pl-4">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-0 bottom-0 left-1.5 w-px bg-slate-200"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-3.5 left-1.5 h-px w-2.5 bg-slate-200"
              />
              <button
                type="button"
                data-testid="chapter-node-unassigned"
                onClick={() => setUnassignedExpanded((v) => !v)}
                className="flex w-full items-center justify-between rounded-md border border-dashed border-slate-200 bg-slate-50/70 px-2 py-1 text-left text-[11px] text-slate-500 hover:bg-slate-100"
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
                <ul className="mt-1 ml-2 space-y-1 border-l border-slate-200 pl-2">
                  {unassignedMaterials.map((m) => (
                    <li
                      key={m.material_id}
                      onClick={() => onSelectMaterial(m, false)}
                      onDoubleClick={() => onSelectMaterial(m, true)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        onContextMenuMaterial(e, m);
                      }}
                      className="flex cursor-pointer items-center justify-between gap-1.5 rounded border border-slate-100 bg-white px-2 py-1 text-[11px] text-slate-600 hover:border-slate-200"
                    >
                      <span className="truncate">{m.filename}</span>
                      <span className="shrink-0 text-[10px] tabular-nums text-slate-400">{m.page_count} 页</span>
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-6"
        >
          <div className="flex max-h-[82vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <div className="flex items-center gap-2">
                <Network className="h-4 w-4 text-indigo-600" />
                <h3 className="text-sm font-bold text-slate-900">{subjectName} · 章节知识图谱</h3>
                <span className="text-xs text-slate-500">点击任意章节节点查看其附属资料并预览</span>
              </div>
              <button
                type="button"
                aria-label="关闭图谱视图"
                onClick={() => setShowGraphModal(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid flex-1 grid-cols-3 overflow-hidden">
              <div className="col-span-2 overflow-auto bg-slate-50/70 p-6">
                <div className="flex items-center gap-6">
                  {/* Root Node */}
                  <div className="flex shrink-0 items-center gap-2 rounded-xl border-2 border-indigo-500 bg-indigo-600 px-4 py-3 text-sm font-bold text-white shadow-md">
                    <BookOpen className="h-4 w-4" />
                    <span>{subjectName}</span>
                  </div>

                  {/* Connector + Chapter Nodes */}
                  <div className="relative flex-1 space-y-2.5 border-l-2 border-indigo-200 pl-5">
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
                              className="absolute -left-5 h-0.5 w-5 bg-indigo-200"
                            />
                            <button
                              type="button"
                              onClick={() => setSelectedGraphChapterId(ch.chapter_id)}
                              className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition ${
                                active
                                  ? "border-indigo-500 bg-indigo-50 font-semibold text-indigo-900 shadow-sm"
                                  : "border-slate-200 bg-white text-slate-700 hover:border-indigo-300"
                              }`}
                            >
                              <span className="truncate">
                                {ch.order_no}. {ch.title}
                              </span>
                              <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] tabular-nums text-slate-600">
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
              <div className="flex flex-col border-l border-slate-200 bg-white p-4">
                <p className="text-xs font-bold text-slate-800">
                  {graphChapter ? `${graphChapter.order_no}. ${graphChapter.title}` : "选择章节"}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  附属资料（{graphChapterMaterials.length}）
                </p>

                <div className="mt-3 flex-1 space-y-1.5 overflow-y-auto">
                  {graphChapterMaterials.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-400">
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
                        className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-left text-xs text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/40"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <FileText className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                          <span className="truncate font-medium">{m.filename}</span>
                        </span>
                        <span className="shrink-0 text-[10px] text-slate-400">{m.page_count} 页</span>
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
