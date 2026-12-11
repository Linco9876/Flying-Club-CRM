import React, { useEffect, useId, useState, useRef } from 'react';
import { Plane, User, EyeOff, Eye, GripVertical, ChevronDown, ChevronUp, Search, Settings2, X } from 'lucide-react';

export interface ManagedResource {
  id: string;
  name: string;
  type: 'aircraft' | 'instructor';
  status?: string;
}

interface ResourceManagerPanelProps {
  resources: ManagedResource[];
  hiddenIds: Set<string>;
  orderedIds: string[];
  onHide: (id: string) => void;
  onShow: (id: string) => void;
  onShowAll?: () => void;
  onReorder: (newOrder: string[]) => void;
  compact?: boolean;
  inline?: boolean;
  enableDrag?: boolean;
}

export const ResourceManagerPanel: React.FC<ResourceManagerPanelProps> = ({
  resources,
  hiddenIds,
  orderedIds,
  onHide,
  onShow,
  onShowAll,
  onReorder,
  compact = false,
  inline = false,
  enableDrag = !inline,
}) => {
  const [open, setOpen] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [search, setSearch] = useState('');
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const dragNode = useRef<HTMLDivElement | null>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  const visibleResources = orderedIds
    .map(id => resources.find(r => r.id === id))
    .filter((r): r is ManagedResource => !!r && !hiddenIds.has(r.id));

  const hiddenResources = resources.filter(r => hiddenIds.has(r.id));
  const query = search.trim().toLowerCase();
  const matchesSearch = (resource: ManagedResource) => resource.name.toLowerCase().includes(query);
  const matchingHiddenResources = hiddenResources.filter(matchesSearch);
  const matchingVisibleResources = visibleResources.filter(matchesSearch);

  const handleDragStart = (e: React.DragEvent, id: string) => {
    setDraggingId(id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', id);
    dragNode.current = e.currentTarget as HTMLDivElement;
  };

  const handleDragOver = (e: React.DragEvent, id: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (id !== draggingId) {
      setDragOverId(id);
    }
  };

  const handleDrop = (e: React.DragEvent, targetId: string) => {
    e.preventDefault();
    if (!draggingId || draggingId === targetId) return;

    const newOrder = [...orderedIds];
    const fromIdx = newOrder.indexOf(draggingId);
    const toIdx = newOrder.indexOf(targetId);

    if (fromIdx === -1 || toIdx === -1) return;

    newOrder.splice(fromIdx, 1);
    newOrder.splice(toIdx, 0, draggingId);

    onReorder(newOrder);
    setDraggingId(null);
    setDragOverId(null);
  };

  const handleDragEnd = () => {
    setDraggingId(null);
    setDragOverId(null);
  };

  const moveResource = (id: string, direction: -1 | 1) => {
    const visibleIndex = matchingVisibleResources.findIndex(resource => resource.id === id);
    const targetId = matchingVisibleResources[visibleIndex + direction]?.id;
    if (!targetId) return;
    const nextOrder = [...orderedIds];
    const fromIndex = nextOrder.indexOf(id);
    const targetIndex = nextOrder.indexOf(targetId);
    [nextOrder[fromIndex], nextOrder[targetIndex]] = [nextOrder[targetIndex], nextOrder[fromIndex]];
    onReorder(nextOrder);
  };

  const hiddenCount = hiddenResources.length;
  const desktopInline = inline && enableDrag;
  const showAllButton = hiddenCount > 0 && onShowAll && (
    <button type="button" onClick={onShowAll}
      className="shrink-0 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-[#363b45] dark:bg-[#171a21] dark:text-gray-100 dark:hover:bg-[#262b33]">
      Show all
    </button>
  );

  return (
    <div className="relative">
      {!inline && <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className={`flex items-center space-x-1.5 rounded-lg border transition-colors ${compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-sm'} ${
          open
            ? 'bg-gray-900 text-white border-gray-900'
            : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
        }`}
        title="Manage resources"
        aria-expanded={open}
        aria-controls={panelId}
      >
        <Settings2 className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
        <span className="hidden sm:inline">Resources</span>
        {hiddenCount > 0 && (
          <span className={`text-xs font-semibold px-1.5 py-0.5 rounded-full ${open ? 'bg-white text-gray-900' : 'bg-amber-100 text-amber-700'}`}>
            {hiddenCount}
          </span>
        )}
        <ChevronDown className={`h-3 w-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>}

      {(inline || open) && (
        <>
          {/* backdrop */}
          {!inline && <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />}

          <div id={panelId} className={inline ? 'overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700' : 'resource-mobile-panel fixed inset-x-0 bottom-0 z-40 max-h-[calc(var(--portal-viewport-height)*0.75)] overflow-hidden rounded-t-3xl border border-gray-200 bg-white shadow-2xl sm:absolute sm:bottom-auto sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-80 sm:max-h-none sm:rounded-xl dark:border-[#363b45] dark:bg-[#171a21]'} role={inline ? undefined : 'dialog'} aria-modal={inline ? undefined : true} aria-label="Manage calendar resources">
            {!desktopInline && <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 dark:border-[#2c2f36] dark:bg-[#11141a]">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">Manage resources</p>
                  <p className="text-xs text-gray-500 mt-0.5 dark:text-gray-400">
                    {enableDrag ? 'Drag or use the arrows to reorder columns.' : 'Use the arrows to reorder. Tap the eye to hide.'}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {showAllButton}
                  {!inline && <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-[#262b33]"
                    aria-label="Close resource manager"
                  >
                    <X className="h-4 w-4" />
                  </button>}
                </div>
              </div>
            </div>}
            {desktopInline && (resources.length >= 8 || showAllButton) && (
              <div className="flex items-center justify-end gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-700">
                {resources.length >= 8 && <label className="relative min-w-0 flex-1">
                  <span className="sr-only">Find an aircraft or instructor</span>
                  <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-500" />
                  <input type="search" value={search} onChange={event => {
                    setSearch(event.target.value);
                    if (event.target.value.trim()) setShowHidden(true);
                  }}
                    placeholder="Find an aircraft or instructor"
                    className="min-h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-2 text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:border-slate-700 dark:bg-slate-800" />
                </label>}
                {showAllButton}
              </div>
            )}

            {/* Visible resources — draggable */}
            <div className={`space-y-1 p-2 ${inline ? '' : 'max-h-64 overflow-y-auto'}`}>
              {!matchingVisibleResources.length && (
                <p className="text-xs text-gray-500 text-center py-3 dark:text-gray-400">
                  {matchingHiddenResources.length ? 'Matching resources are hidden below.' : 'No visible resources match.'}
                </p>
              )}
              {matchingVisibleResources.map((resource, index) => (
                <div
                  key={resource.id}
                  draggable={enableDrag}
                  onDragStart={e => handleDragStart(e, resource.id)}
                  onDragOver={e => handleDragOver(e, resource.id)}
                  onDrop={e => handleDrop(e, resource.id)}
                  onDragEnd={handleDragEnd}
                  className={`flex select-none items-center gap-2 rounded-lg px-2 transition-colors ${inline ? 'py-0.5' : 'py-2'} ${enableDrag ? 'cursor-grab active:cursor-grabbing' : ''} ${
                    draggingId === resource.id
                      ? 'opacity-40 bg-gray-100 dark:bg-[#262b33]'
                      : dragOverId === resource.id
                      ? 'bg-blue-50 border border-blue-300 dark:bg-blue-950/30 dark:border-blue-700'
                      : 'hover:bg-gray-50 border border-transparent dark:hover:bg-[#262b33]'
                  }`}
                >
                  {enableDrag && <GripVertical className="h-4 w-4 shrink-0 text-gray-400" />}
                  <div className={`p-1 rounded ${resource.type === 'aircraft' ? 'bg-blue-100' : 'bg-emerald-100'}`}>
                    {resource.type === 'aircraft'
                      ? <Plane className="h-3.5 w-3.5 text-blue-600" />
                      : <User className="h-3.5 w-3.5 text-emerald-600" />
                    }
                  </div>
                  <span className={`min-w-0 flex-1 text-sm font-medium text-gray-800 dark:text-gray-100 ${inline ? 'break-words leading-tight' : 'truncate'}`}>{resource.name}</span>
                  {resource.status && resource.status !== 'serviceable' && (
                    <span className="text-xs text-red-500 capitalize">{resource.status}</span>
                  )}
                  <div className="flex">
                    <button
                      type="button"
                      onClick={() => moveResource(resource.id, -1)}
                      disabled={index === 0}
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 disabled:opacity-30 sm:h-8 sm:w-8 dark:hover:bg-[#11141a]"
                      aria-label={`Move ${resource.name} up`}
                    >
                      <ChevronUp className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveResource(resource.id, 1)}
                      disabled={index === matchingVisibleResources.length - 1}
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 disabled:opacity-30 sm:h-8 sm:w-8 dark:hover:bg-[#11141a]"
                      aria-label={`Move ${resource.name} down`}
                    >
                      <ChevronDown className="h-4 w-4" />
                    </button>
                  </div>
                  <button
                    onClick={() => onHide(resource.id)}
                    className={`flex ${desktopInline ? 'h-9 w-9' : 'h-11 w-11'} items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:text-gray-300 dark:hover:bg-[#11141a] dark:hover:text-gray-100`}
                    title="Hide resource"
                    aria-label={`Hide ${resource.name}`}
                  >
                    <EyeOff className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>

            {/* Hidden resources section */}
            {matchingHiddenResources.length > 0 && (
              <>
                <div className="border-t border-gray-100 dark:border-[#2c2f36]">
                  <button
                    onClick={() => setShowHidden(s => !s)}
                    aria-expanded={showHidden}
                    className="w-full flex items-center justify-between px-4 py-2 text-xs font-medium text-gray-500 hover:bg-gray-50 transition-colors dark:text-gray-300 dark:hover:bg-[#262b33]"
                  >
                    <span className="flex items-center gap-1.5">
                      <EyeOff className="h-3.5 w-3.5" />
                      Hidden ({matchingHiddenResources.length})
                    </span>
                    <ChevronDown className={`h-3 w-3 transition-transform ${showHidden ? 'rotate-180' : ''}`} />
                  </button>

                  {showHidden && (
                    <div className={`space-y-1 bg-gray-50 p-2 dark:bg-[#11141a] ${inline ? '' : 'max-h-40 overflow-y-auto'}`}>
                      {matchingHiddenResources.map(resource => (
                        <div
                          key={resource.id}
                          className="flex items-center gap-2 px-2 py-2 rounded-lg hover:bg-white transition-colors border border-transparent dark:hover:bg-[#262b33]"
                        >
                          <div className={`p-1 rounded ${resource.type === 'aircraft' ? 'bg-blue-100' : 'bg-emerald-100'} opacity-50`}>
                            {resource.type === 'aircraft'
                              ? <Plane className="h-3.5 w-3.5 text-blue-600" />
                              : <User className="h-3.5 w-3.5 text-emerald-600" />
                            }
                          </div>
                          <span className="flex-1 text-sm text-gray-400 truncate">{resource.name}</span>
                          <button
                            onClick={() => onShow(resource.id)}
                            className="flex h-11 w-11 items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-gray-100 hover:text-blue-600 dark:hover:bg-[#171a21]"
                            title="Show resource"
                            aria-label={`Show ${resource.name}`}
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
};
