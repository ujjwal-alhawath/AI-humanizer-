"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  RefreshCw,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { HumanizationHistoryItemDto } from "@/types/api";

interface HistoryPagination {
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly totalPages: number;
}

interface HistoryBrowserProps {
  readonly title?: string;
  readonly description?: string;
  readonly items: readonly HumanizationHistoryItemDto[];
  readonly loading?: boolean;
  readonly error?: string | null;
  readonly emptyTitle?: string;
  readonly emptyDescription?: string;
  readonly pagination?: HistoryPagination | null;
  readonly onPageChange?: (page: number) => void;
  readonly onRefresh?: () => void;
  readonly onLoadIntoEditor?: (item: HumanizationHistoryItemDto) => void;
  readonly emptyAction?: React.ReactNode;
}

function formatHistoryDate(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "Recently";
  }
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function HistoryBrowser({
  title = "Humanization History",
  description = "Saved revisions scoped to your authenticated account",
  items,
  loading = false,
  error = null,
  emptyTitle = "No humanization history yet",
  emptyDescription = "Your rewritten drafts will appear here once you complete your first humanization.",
  pagination = null,
  onPageChange,
  onRefresh,
  onLoadIntoEditor,
  emptyAction,
}: HistoryBrowserProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const activeExpandedId =
    expandedId === "__none__"
      ? null
      : expandedId && items.some((entry) => entry.id === expandedId)
        ? expandedId
        : (items[0]?.id ?? null);

  async function handleCopyText(text: string, key: string) {
    if (!text.trim() || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 2000);
    } catch {
      // Clipboard write may be blocked by browser permissions
    }
  }

  return (
    <Card className="border-border/80 shadow-xs">
      <CardHeader className="border-b pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">{title}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="tabular-nums">
              {pagination
                ? `${pagination.total} ${pagination.total === 1 ? "item" : "items"}`
                : items.length === 0
                  ? "Empty"
                  : `${items.length} ${items.length === 1 ? "item" : "items"}`}
            </Badge>
            {onRefresh && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRefresh}
                disabled={loading}
                aria-label="Refresh humanization history"
              >
                <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
                Refresh
              </Button>
            )}
          </div>
          <span className="sr-only" aria-live="polite">
            {loading ? "Loading saved humanization history..." : ""}
          </span>
        </div>
      </CardHeader>

      {error && (
        <CardContent className="pt-4">
          <div className="rounded-lg border border-amber-500/30 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-950">
            {error}
          </div>
        </CardContent>
      )}

      {items.length === 0 ? (
        <CardContent className="flex min-h-[200px] flex-col items-center justify-center py-8 text-center">
          <div className="flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Clock className="size-5" />
          </div>
          <h3 className="mt-4 text-sm font-semibold text-foreground">{emptyTitle}</h3>
          <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-muted-foreground">
            {emptyDescription}
          </p>
          {emptyAction ? <div className="mt-4">{emptyAction}</div> : null}
        </CardContent>
      ) : (
        <>
          <CardContent className="divide-y divide-border/70 p-0">
            {items.map((item) => {
              const isExpanded = activeExpandedId === item.id;
              return (
                <div key={item.id} className="px-4 py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedId((current) =>
                          current === item.id ? "__none__" : item.id,
                        )
                      }
                      aria-expanded={isExpanded}
                      className="flex flex-1 flex-col gap-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="secondary">{item.tone}</Badge>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {item.wordCount.toLocaleString()} words ·{" "}
                          {formatHistoryDate(item.createdAt)}
                        </span>
                      </div>
                      {!isExpanded && (
                        <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                          {item.rewrittenText}
                        </p>
                      )}
                    </button>

                    <div className="flex items-center gap-1.5">
                      {onLoadIntoEditor && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => onLoadIntoEditor(item)}
                          className="h-7 px-2 text-xs"
                        >
                          Load in editor
                          <ArrowUpRight className="size-3" />
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-expanded={isExpanded}
                        onClick={() =>
                          setExpandedId(isExpanded ? "__none__" : item.id)
                        }
                        className="h-7 px-2.5 text-xs"
                      >
                        {isExpanded ? "Hide details" : "Inspect"}
                      </Button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="mt-3 grid gap-3 rounded-lg border border-border/80 bg-muted/20 p-3 md:grid-cols-2">
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                            Saved Original
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-6 px-2 text-[11px]"
                            onClick={() =>
                              void handleCopyText(item.originalText, `${item.id}-orig`)
                            }
                          >
                            {copiedKey === `${item.id}-orig` ? (
                              <>
                                <Check className="size-3 text-emerald-600" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="size-3" />
                                Copy
                              </>
                            )}
                          </Button>
                        </div>
                        <p className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-md border border-border/60 bg-background p-2.5 text-xs leading-relaxed text-foreground">
                          {item.originalText}
                        </p>
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                            Saved Rewrite
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-6 px-2 text-[11px]"
                            onClick={() =>
                              void handleCopyText(item.rewrittenText, `${item.id}-out`)
                            }
                          >
                            {copiedKey === `${item.id}-out` ? (
                              <>
                                <Check className="size-3 text-emerald-600" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="size-3" />
                                Copy
                              </>
                            )}
                          </Button>
                        </div>
                        <p className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-md border border-border/60 bg-background p-2.5 text-xs leading-relaxed text-foreground">
                          {item.rewrittenText}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </CardContent>

          {pagination && pagination.totalPages > 1 && onPageChange && (
            <div className="flex items-center justify-between border-t px-4 py-3 text-xs text-muted-foreground">
              <span className="tabular-nums">
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loading || pagination.page <= 1}
                  onClick={() => onPageChange(pagination.page - 1)}
                  className="h-7 px-2"
                >
                  <ChevronLeft className="size-3.5" />
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loading || pagination.page >= pagination.totalPages}
                  onClick={() => onPageChange(pagination.page + 1)}
                  className="h-7 px-2"
                >
                  Next
                  <ChevronRight className="size-3.5" />
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
