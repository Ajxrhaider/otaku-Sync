"use client";
// apps/web/src/app/library/library-view.tsx
//
// The interactive record: filter (genre/season/year/format/status/kind +
// free text), group (genre/season/format/status/year), sort (updated/
// title/progress/score/year), all three name forms per title, per-platform
// snapshots side by side, the ask-user conflict prompt, per-user hierarchy
// editors (anime + manga), and full-library import with per-platform
// outcomes. Server data flows in as props; every mutation POSTs to the
// /api/library routes and revalidates with router.refresh().
import { useMemo, useRef, useState } from "react";
import { onCoverError } from "@/lib/cover-placeholder";
import { FilterSelect } from "./filter-select";
import { entriesToCsv, entriesToJson } from "@/lib/library/file-transfer";
import { readableSubtype } from "@/lib/library/subtype";
import {
  EMPTY_FILTERS,
  entryMatches,
  type CatFilter,
  type CategoryFilters,
  type CategoryKey,
} from "@/lib/library/filter-match";
import type { ImportProgress } from "@/lib/library/progress";
import { useRouter } from "next/navigation";
import { stepProgress } from "@/lib/library/progress";

// ── Serialized shapes (Dates arrive as ISO strings) ─────────────────────
export interface PlatformStateJson {
  platform: string;
  status: string | null;
  episode: number | null;
  chapter: number | null;
  volume: number | null;
  score: number | null;
  progressAt: string | null;
  updatedAt: string;
}

export interface LibraryEntryJson {
  id: string;
  kind: string;
  title: string;
  titleRomaji: string | null;
  titleEnglish: string | null;
  titleJapanese: string | null;
  status: string | null;
  episode: number | null;
  chapter: number | null;
  volume: number | null;
  score: number | null;
  progressSource: string;
  progressAt: string | null;
  needsDecision: boolean;
  customHierarchy: string[];
  genres: string[];
  season: string | null;
  year: number | null;
  format: string | null;
  country: string | null;
  mediaStatus: string | null;
  totalEpisodes: number | null;
  totalChapters: number | null;
  totalVolumes: number | null;
  coverUrl: string | null;
  isAdult: boolean;
  platformIds: Record<string, string>;
  states: PlatformStateJson[];
  updatedAt: string;
}

interface Props {
  entries: LibraryEntryJson[];
  hierarchies: { anime: string[]; manga: string[] };
  preferences: { anime: string[]; manga: string[] };
  connected: string[];
  degraded: boolean;
}

// ── Display vocabularies ────────────────────────────────────────────────
const PLATFORM_LABELS: Record<string, string> = {
  myanimelist: "MyAnimeList",
  anilist: "AniList",
  kitsu: "Kitsu",
  simkl: "Simkl",
  shikimori: "Shikimori",
  mangaupdates: "MangaUpdates",
  mangabaka: "MangaBaka",
  anidb: "AniDB",
  "anime-planet": "Anime-Planet",
};

const platformLabel = (p: string) => PLATFORM_LABELS[p] ?? p;

/** Shared vocabulary, kind-aware wording (manga reads, anime watches). */
function statusLabel(status: string | null, kind: string): string {
  if (!status) return "—";
  if (status === "watching") return kind === "manga" ? "Reading" : "Watching";
  if (status === "planned")
    return kind === "manga" ? "Plan to read" : "Plan to watch";
  if (status === "paused") return kind === "manga" ? "On hold" : "On hold";
  return status.charAt(0).toUpperCase() + status.slice(1);
}

const STATUS_COLORS: Record<string, string> = {
  watching: "bg-emerald-900/60 text-emerald-300 border-emerald-800",
  completed: "bg-sky-900/60 text-sky-300 border-sky-800",
  planned: "bg-gray-800 text-gray-300 border-gray-700",
  paused: "bg-amber-900/50 text-amber-300 border-amber-800",
  dropped: "bg-rose-950/70 text-rose-300 border-rose-900",
};

/** Every status the unified model carries (sync-core WATCH_STATUSES —
 *  every tracker's statuses map into these five). Single source for the
 *  quick card select AND the full edit panel. */
const STATUS_OPTIONS = [
  "planned",
  "watching",
  "completed",
  "paused",
  "dropped",
] as const;

/** Compact readout inside the −/+ stepper: "Ep. 12 / 24", "Ch. 5". */
function stepperLabel(e: LibraryEntryJson): string {
  if (e.kind === "manga") {
    const n = e.chapter ?? 0;
    return e.totalChapters != null
      ? `Ch. ${n} / ${e.totalChapters}`
      : `Ch. ${n}`;
  }
  const n = e.episode ?? 0;
  return e.totalEpisodes != null ? `Ep. ${n} / ${e.totalEpisodes}` : `Ep. ${n}`;
}

/**
 * Cards rendered per page. The library SSR'd all 2643 cards on every
 * visit (31.6s of React render) — only a window ships to the DOM now.
 */
const PAGE_SIZE = 48;

const SEASON_LABELS: Record<string, string> = {
  winter: "Winter",
  spring: "Spring",
  summer: "Summer",
  fall: "Fall",
};

function formatDate(iso: string | null): string {
  if (!iso) return "unknown time";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "unknown time";
  return d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// ── Toolbar select (native, accessible) ─────────────────────────────────
function ToolbarSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-gray-400">
      <span>{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="bg-gray-900 border border-gray-800 text-gray-200 text-sm rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-600"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

// ── Hierarchy editor (up/down reorder, save per kind) ───────────────────
function HierarchyEditor({
  hierarchies,
  onSave,
  saving,
}: {
  hierarchies: { anime: string[]; manga: string[] };
  onSave: (kind: "anime" | "manga", order: string[]) => Promise<void>;
  saving: boolean;
}) {
  const [anime, setAnime] = useState<string[]>(hierarchies.anime);
  const [manga, setManga] = useState<string[]>(hierarchies.manga);

  const move = (
    kind: "anime" | "manga",
    list: string[],
    set: (v: string[]) => void,
    index: number,
    dir: -1 | 1,
  ) => {
    const next = [...list];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    set(next);
  };

  const renderList = (
    kind: "anime" | "manga",
    list: string[],
    set: (v: string[]) => void,
  ) => (
    <div className="space-y-2">
      {list.map((p, i) => (
        <div
          key={p}
          className="flex items-center gap-2 bg-gray-900 border border-gray-800 rounded-lg px-3 py-2"
        >
          <span className="text-xs font-mono text-gray-500 w-5">{i + 1}</span>
          <span className="flex-1 text-sm text-gray-200">
            {platformLabel(p)}
            {i === 0 && (
              <span className="ml-2 text-[10px] uppercase tracking-wide text-indigo-400">
                most correct
              </span>
            )}
          </span>
          <button
            type="button"
            aria-label={`Move ${platformLabel(p)} up`}
            onClick={() => move(kind, list, set, i, -1)}
            disabled={i === 0 || saving}
            className="text-gray-400 hover:text-gray-100 disabled:opacity-30 px-2"
          >
            ▲
          </button>
          <button
            type="button"
            aria-label={`Move ${platformLabel(p)} down`}
            onClick={() => move(kind, list, set, i, 1)}
            disabled={i === list.length - 1 || saving}
            className="text-gray-400 hover:text-gray-100 disabled:opacity-30 px-2"
          >
            ▼
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onSave(kind, list)}
        disabled={saving}
        className="w-full text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-lg px-4 py-2 transition-colors"
      >
        {saving ? "Saving…" : `Save ${kind} hierarchy`}
      </button>
    </div>
  );

  return (
    <div className="mb-6 bg-gray-900 border border-gray-800 rounded-xl p-4 sm:p-5">
      <h2 className="font-semibold mb-1">Platform hierarchy</h2>
      <p className="text-sm text-gray-400 mb-4">
        When services disagree, the platform higher in this list wins — unless a
        newer update overrides it, or an entry has its own pinned order. Drag
        with ▲▼; most correct first.
      </p>
      <div className="grid gap-6 md:grid-cols-2">
        <div>
          <h3 className="text-sm font-semibold text-gray-300 mb-2">
            Anime authority
          </h3>
          {renderList("anime", anime, setAnime)}
        </div>
        <div>
          <h3 className="text-sm font-semibold text-gray-300 mb-2">
            Manga authority
          </h3>
          {renderList("manga", manga, setManga)}
        </div>
      </div>
    </div>
  );
}

// ── Conflict prompt (ask-user escalation) ───────────────────────────────
function ConflictPrompt({
  entry,
  onChoose,
  busy,
}: {
  entry: LibraryEntryJson;
  onChoose: (platform: string) => Promise<void>;
  busy: boolean;
}) {
  const ordered = [...entry.states].sort((a, b) =>
    // Newest snapshot first — the user sees recency, then decides.
    (b.progressAt ?? b.updatedAt).localeCompare(a.progressAt ?? a.updatedAt),
  );
  return (
    <div
      role="alert"
      className="mt-3 bg-amber-950/50 border border-amber-800 rounded-lg p-3 sm:p-4"
    >
      <p className="text-sm font-semibold text-amber-200 mb-1">
        Which record is more correct?
      </p>
      <p className="text-xs text-amber-300/80 mb-3">
        Neither recency nor your hierarchy could decide this one — pick the
        platform that&apos;s right for {entry.title}. Your choice pins the order
        for this entry and syncs the others.
      </p>
      <div className="flex flex-wrap gap-2">
        {ordered.map((s) => (
          <button
            key={s.platform}
            type="button"
            disabled={busy}
            onClick={() => onChoose(s.platform)}
            className="text-left bg-gray-950/70 hover:bg-gray-900 border border-amber-800/70 rounded-lg px-3 py-2 transition-colors disabled:opacity-50"
          >
            <span className="block text-xs font-semibold text-amber-200">
              {platformLabel(s.platform)}
            </span>
            <span className="block text-xs text-gray-300">
              {statusLabel(s.status, entry.kind)} ·{" "}
              {entry.kind === "manga"
                ? s.chapter != null
                  ? `Ch. ${s.chapter}`
                  : "—"
                : s.episode != null
                  ? `Ep. ${s.episode}`
                  : "—"}
              {s.score != null ? ` · ★${s.score}` : ""}
            </span>
            <span className="block text-[10px] text-gray-500">
              updated {formatDate(s.progressAt ?? s.updatedAt)}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ── Main view ───────────────────────────────────────────────────────────
export function LibraryView({
  entries,
  hierarchies,
  preferences,
  connected,
  degraded,
}: Props) {
  const router = useRouter();
  const [cat, setCat] = useState<CategoryFilters>(EMPTY_FILTERS());
  const setCatPart = (key: CategoryKey, patch: Partial<CatFilter>) =>
    setCat((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("updated");
  const [group, setGroup] = useState("none");
  const [conflictsOnly, setConflictsOnly] = useState(false);
  const [showEditor, setShowEditor] = useState(false);
  const [busy, setBusy] = useState(false);
  const [importOutcomes, setImportOutcomes] = useState<
    Array<{
      platform: string;
      fetched: number;
      ingested: number;
      conflicts: number;
      error?: string;
    }>
  >([]);
  const [importing, setImporting] = useState(false);
  const [resolveBusy, setResolveBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // ── Bulk selection mode ────────────────────────────────────────────────
  // Checkbox per card → one bulk request (status/score only — progress is
  // per-title by nature). Fan-out is skipped server-side for bulk (rate
  // limits); the success notice says providers catch up on next sync.
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkStatus, setBulkStatus] = useState(""); // "" = keep current
  const [bulkScore, setBulkScore] = useState(""); // "" = keep current
  const [bulkBusy, setBulkBusy] = useState(false);

  // Inline edit panel: one entry open at a time, values staged as
  // strings (input-friendly) and parsed back on save.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editSet, setEditSet] = useState({
    status: "watching",
    episode: "",
    chapter: "",
    volume: "",
    score: "",
  });
  const [editBusy, setEditBusy] = useState(false);
  // Quick card controls (status select, ± progress stepper): one save
  // at a time; the ref is the hard guard (state updates are async, so
  // a double-click could otherwise fire two fan-outs).
  const [quickBusyId, setQuickBusyId] = useState<string | null>(null);
  const quickInFlight = useRef(false);
  /** Live import bar state — polled while the import POST is in flight. */
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(
    null,
  );
  const progressTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  /** Current window into `filtered` — advanced by Load more. */
  const [page, setPage] = useState(1);

  const refresh = () => router.refresh();

  // Facet unions (computed once per data load).
  const facets = useMemo(() => {
    const genres = new Set<string>();
    const seasons = new Set<string>();
    const years = new Set<number>();
    const formats = new Set<string>();
    for (const e of entries) {
      e.genres.forEach((g) => genres.add(g));
      if (e.season) seasons.add(e.season);
      if (e.year != null) years.add(e.year);
      if (e.format) formats.add(e.format);
    }
    return {
      genres: [...genres].sort(),
      seasons: ["winter", "spring", "summer", "fall"].filter((s) =>
        seasons.has(s),
      ),
      years: [...years].sort((a, b) => b - a),
      formats: [...formats].sort(),
    };
  }, [entries]);

  const filtered = useMemo(() => {
    const out = entries.filter((e) =>
      entryMatches(e, cat, query, conflictsOnly, e.needsDecision),
    );

    const progressOf = (e: LibraryEntryJson) =>
      e.kind === "manga" ? (e.chapter ?? -1) : (e.episode ?? -1);
    out.sort((a, b) => {
      switch (sort) {
        case "title":
          return a.title.localeCompare(b.title);
        case "progress":
          return progressOf(b) - progressOf(a);
        case "score":
          return (b.score ?? -1) - (a.score ?? -1);
        case "year":
          return (b.year ?? -1) - (a.year ?? -1);
        case "yearAsc":
          return (a.year ?? 9999) - (b.year ?? 9999);
        default:
          return b.updatedAt.localeCompare(a.updatedAt);
      }
    });
    return out;
  }, [entries, cat, query, sort, conflictsOnly]);

  // The window the DOM renders: first `page * PAGE_SIZE` of the filtered
  // and sorted list. Everything downstream (groups, empty state) reads
  // this, so a 2643-title library behaves like a 48-card page.
  const visible = useMemo(
    () => filtered.slice(0, page * PAGE_SIZE),
    [filtered, page],
  );

  // Any filter/sort/search/group change → back to the first page.
  // React's "adjust state during render" pattern (not an effect — the
  // setState-in-effect lint correctly rejects cascading renders).
  const filterKey = [
    JSON.stringify(cat),
    query,
    sort,
    conflictsOnly ? "1" : "0",
    group,
  ].join("|");
  const [lastFilterKey, setLastFilterKey] = useState(filterKey);
  if (filterKey !== lastFilterKey) {
    setLastFilterKey(filterKey);
    setPage(1);
  }

  const groups = useMemo(() => {
    if (group === "none") return [{ key: "", items: visible }];
    const map = new Map<string, LibraryEntryJson[]>();
    for (const e of visible) {
      let key: string;
      switch (group) {
        case "genre":
          key = e.genres[0] ?? "Ungenred";
          break;
        case "season":
          key = e.season
            ? `${SEASON_LABELS[e.season] ?? e.season} ${e.year ?? ""}`.trim()
            : "No season";
          break;
        case "format":
          key =
            readableSubtype(e.kind, e.format, e.country) ?? "Unknown format";
          break;
        case "status":
          key = statusLabel(e.status, e.kind);
          break;
        case "year":
          key = e.year != null ? String(e.year) : "Unknown year";
          break;
        default:
          key = "";
      }
      const bucket = map.get(key);
      if (bucket) bucket.push(e);
      else map.set(key, [e]);
    }
    return [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([key, items]) => ({ key, items }));
  }, [visible, group]);

  const conflictCount = entries.filter((e) => e.needsDecision).length;

  /** Open the edit panel for one entry, pre-filled with its current record. */
  function openEdit(e: LibraryEntryJson) {
    setEditingId(e.id);
    setEditSet({
      status: e.status ?? "watching",
      episode: e.episode != null ? String(e.episode) : "",
      chapter: e.chapter != null ? String(e.chapter) : "",
      volume: e.volume != null ? String(e.volume) : "",
      score: e.score != null ? String(e.score) : "",
    });
    setNotice(null);
  }

  /** Save the manual edit → /api/library/update (record + fan-out). */
  async function saveEdit(e: LibraryEntryJson) {
    const set: Record<string, unknown> = { status: editSet.status };
    const num = (v: string) => (v.trim() === "" ? undefined : Number(v));
    if (e.kind === "anime") {
      const ep = num(editSet.episode);
      if (ep !== undefined) set.episode = ep;
    } else {
      const ch = num(editSet.chapter);
      const vol = num(editSet.volume);
      if (ch !== undefined) set.chapter = ch;
      if (vol !== undefined) set.volume = vol;
    }
    const sc = num(editSet.score);
    if (sc !== undefined) set.score = sc;
    setEditBusy(true);
    try {
      const res = await fetch("/api/library/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entryId: e.id, kind: e.kind, set }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.ok) {
        setNotice(`Saved — synced to ${e.states.length || 1} platform(s).`);
        setEditingId(null);
        refresh();
      } else {
        setNotice(data.error ?? "Could not save the edit");
      }
    } catch {
      setNotice("Could not save the edit");
    } finally {
      setEditBusy(false);
    }
  }

  /** Apply the bulk status/score to every selected entry (one request). */
  async function applyBulk() {
    const set: Record<string, unknown> = {};
    if (bulkStatus) set.status = bulkStatus;
    if (bulkScore.trim() !== "") {
      const sc = Number(bulkScore);
      if (!Number.isFinite(sc) || sc < 0 || sc > 10) {
        setNotice("Bulk score must be between 0 and 10");
        return;
      }
      set.score = sc;
    }
    if (Object.keys(set).length === 0) {
      setNotice("Choose a status or a score to apply");
      return;
    }
    setBulkBusy(true);
    try {
      const res = await fetch("/api/library/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entryIds: [...selectedIds], set }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        updated?: number;
        results?: Array<{ ok: boolean }>;
        error?: string;
      };
      if (res.ok) {
        const failed = (data.results ?? []).filter((r) => !r.ok).length;
        setNotice(
          `Updated ${data.updated ?? 0} of ${selectedIds.size} selected` +
            (failed > 0 ? ` — ${failed} failed` : "") +
            ". Providers catch up on the next import or sync.",
        );
        setSelectedIds(new Set());
        refresh();
      } else {
        setNotice(data.error ?? "Bulk edit failed");
      }
    } catch {
      setNotice("Bulk edit failed — check your connection");
    } finally {
      setBulkBusy(false);
    }
  }

  /**
   * One-click save from the card controls (status select / ± stepper).
   * Same /api/library/update + fan-out path as the full edit panel, so
   * the quick controls can never drift from "Save & sync".
   */
  async function quickUpdate(
    e: LibraryEntryJson,
    set: Record<string, unknown>,
    label: string,
  ) {
    if (quickInFlight.current) return; // hard guard against double-fire
    quickInFlight.current = true;
    setQuickBusyId(e.id);
    try {
      const res = await fetch("/api/library/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entryId: e.id, kind: e.kind, set }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
      };
      if (res.ok) {
        setNotice(`${label} — synced to ${e.states.length || 1} platform(s).`);
        refresh();
      } else {
        setNotice(data.error ?? "Could not save the change");
      }
    } catch {
      setNotice("Could not save the change");
    } finally {
      quickInFlight.current = false;
      setQuickBusyId(null);
    }
  }

  /** ± stepper click: clamp the next value, skip no-ops at the bounds. */
  function stepEntry(e: LibraryEntryJson, dir: 1 | -1) {
    if (e.kind === "manga") {
      const next = stepProgress(e.chapter, e.totalChapters, dir);
      if (next === (e.chapter ?? 0)) return;
      void quickUpdate(e, { chapter: next }, `Chapter → ${next}`);
    } else {
      const next = stepProgress(e.episode, e.totalEpisodes, dir);
      if (next === (e.episode ?? 0)) return;
      void quickUpdate(e, { episode: next }, `Episode → ${next}`);
    }
  }

  /** Remove one title from the record (confirm first — no undo). */
  async function removeEntry(e: LibraryEntryJson) {
    const ok = window.confirm(
      `Remove "${e.title}" from your library? This deletes its record and per-platform snapshots.`,
    );
    if (!ok) return;
    setEditBusy(true);
    try {
      const res = await fetch("/api/library/remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entryId: e.id }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.ok) {
        setNotice(`Removed "${e.title}".`);
        setEditingId(null);
        refresh();
      } else {
        setNotice(data.error ?? "Could not remove the entry");
      }
    } catch {
      setNotice("Could not remove the entry");
    } finally {
      setEditBusy(false);
    }
  }

  async function runImport() {
    setImporting(true);
    setNotice(null);
    setImportProgress(null);
    // Poll live counters while the POST runs — the bar shows per-item
    // progress instead of a frozen "Importing…" button.
    if (progressTimer.current) clearInterval(progressTimer.current);
    progressTimer.current = setInterval(() => {
      void fetch("/api/library/import/progress")
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { progress?: ImportProgress } | null) => {
          if (data?.progress) setImportProgress(data.progress);
        })
        .catch(() => {
          /* polling is best-effort — the POST result is authoritative */
        });
    }, 500);
    try {
      const res = await fetch("/api/library/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as {
        outcomes?: typeof importOutcomes;
        error?: string;
      };
      if (!res.ok) {
        setNotice(data.error ?? "Import failed");
      } else {
        setImportOutcomes(data.outcomes ?? []);
        setNotice(null);
      }
      refresh();
    } catch {
      setNotice("Import failed — is the server reachable?");
    } finally {
      if (progressTimer.current) {
        clearInterval(progressTimer.current);
        progressTimer.current = null;
      }
      setImportProgress(null);
      setImporting(false);
    }
  }

  async function resolveChoice(entryId: string, platform: string) {
    setResolveBusy(true);
    try {
      const res = await fetch("/api/library/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entryId, platform }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setNotice(data.error ?? "Could not save your choice");
      } else {
        setNotice(`Saved — ${platformLabel(platform)} wins for that title.`);
      }
      refresh();
    } catch {
      setNotice("Could not save your choice");
    } finally {
      setResolveBusy(false);
    }
  }

  async function saveHierarchy(orderKind: "anime" | "manga", order: string[]) {
    setBusy(true);
    try {
      const res = await fetch("/api/library/hierarchy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: orderKind, order }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setNotice(
        res.ok
          ? `${orderKind === "anime" ? "Anime" : "Manga"} hierarchy saved.`
          : (data.error ?? "Could not save hierarchy"),
      );
      refresh();
    } catch {
      setNotice("Could not save hierarchy");
    } finally {
      setBusy(false);
    }
  }

  function exportLibrary(fmt: "csv" | "json") {
    const text = fmt === "csv" ? entriesToCsv(entries) : entriesToJson(entries);
    const blob = new Blob([text], {
      type: fmt === "csv" ? "text/csv;charset=utf-8" : "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `otaku-sync-library-${new Date().toISOString().slice(0, 10)}.${fmt}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function runFileImport(file: File) {
    setImporting(true);
    setNotice(null);
    setImportProgress(null);
    // Same 500ms progress poll as runImport — the bar shows per-row
    // merge progress instead of a frozen button.
    if (progressTimer.current) clearInterval(progressTimer.current);
    progressTimer.current = setInterval(() => {
      void fetch("/api/library/import/progress")
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { progress?: ImportProgress } | null) => {
          if (data?.progress) setImportProgress(data.progress);
        })
        .catch(() => {
          /* polling is best-effort — the POST result is authoritative */
        });
    }, 500);
    try {
      const text = await file.text();
      const res = await fetch("/api/library/import/file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, filename: file.name }),
      });
      const data = (await res.json()) as {
        outcomes?: typeof importOutcomes;
        warnings?: string[];
        error?: string;
      };
      if (!res.ok) {
        setNotice(data.error ?? "File import failed");
      } else {
        setImportOutcomes(data.outcomes ?? []);
        const warns = data.warnings ?? [];
        if (warns.length > 0) {
          console.warn("[library] file import warnings:", warns);
          setNotice(
            `File imported — ${warns.length} row warning(s), see console.`,
          );
        } else {
          setNotice(null);
        }
      }
      refresh();
    } catch {
      setNotice("File import failed — is the server reachable?");
    } finally {
      if (progressTimer.current) {
        clearInterval(progressTimer.current);
        progressTimer.current = null;
      }
      setImportProgress(null);
      setImporting(false);
    }
  }

  const importable = connected.length > 0;

  return (
    <div>
      {/* ── Degraded (no migration yet) ─────────────────────────────── */}
      {degraded && (
        <div
          role="alert"
          className="mb-6 bg-gray-900 border border-amber-800 rounded-xl p-4 text-sm text-gray-300"
        >
          <strong className="text-amber-300">
            Library storage isn&apos;t set up yet.
          </strong>{" "}
          Run <code className="font-mono text-indigo-300">pnpm db:push</code>{" "}
          once (creates the library tables), restart the dev server, and import
          again. Everything else on the site keeps working.
        </div>
      )}

      {/* ── Import progress ──────────────────────────────────────────── */}
      {importing && importProgress && (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 bg-gray-900 border border-gray-800 rounded-xl p-3"
        >
          {(() => {
            const p = importProgress;
            const pct =
              p.itemsTotal > 0
                ? Math.min(99, Math.round((p.itemsDone / p.itemsTotal) * 100))
                : null;
            const label =
              p.phase === "fetching"
                ? `Fetching ${p.currentPlatform ?? "library"}…`
                : `Importing ${p.currentPlatform ?? "library"} — ${p.itemsDone}/${p.itemsTotal || "?"} titles`;
            return (
              <>
                <div className="flex justify-between text-xs text-gray-400 mb-1.5">
                  <span>{label}</span>
                  {pct !== null && <span>{pct}%</span>}
                </div>
                <div className="h-2 bg-gray-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full bg-indigo-500 transition-all duration-300 ${
                      pct === null ? "w-1/3 animate-pulse" : ""
                    }`}
                    style={pct !== null ? { width: `${pct}%` } : undefined}
                  />
                </div>
              </>
            );
          })()}
        </div>
      )}

      {/* ── Actions row ─────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <button
          type="button"
          onClick={runImport}
          disabled={importing || !importable}
          className="text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-lg px-4 py-2 transition-colors"
        >
          {importing
            ? "Importing…"
            : importable
              ? "Import all libraries"
              : "Connect a tracker first"}
        </button>
        <button
          type="button"
          onClick={() => setShowEditor((v) => !v)}
          className="text-sm font-semibold bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-300 rounded-lg px-4 py-2 transition-colors"
        >
          {showEditor ? "Hide hierarchy editor" : "Edit hierarchy"}
        </button>
        <button
          type="button"
          onClick={() => exportLibrary("csv")}
          className="text-sm font-semibold bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-300 rounded-lg px-4 py-2 transition-colors"
        >
          Export CSV
        </button>
        <button
          type="button"
          onClick={() => exportLibrary("json")}
          className="text-sm font-semibold bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-300 rounded-lg px-4 py-2 transition-colors"
        >
          Export JSON
        </button>
        <button
          type="button"
          onClick={() => {
            setSelectMode((v) => !v);
            setSelectedIds(new Set());
            setBulkStatus("");
            setBulkScore("");
          }}
          aria-pressed={selectMode}
          className={`text-sm font-semibold rounded-lg px-4 py-2 transition-colors border ${
            selectMode
              ? "bg-indigo-950 border-indigo-700 text-indigo-200"
              : "bg-gray-900 hover:bg-gray-800 border-gray-800 text-gray-300"
          }`}
        >
          {selectMode ? "Exit select" : "Select"}
        </button>
        <label
          className={`text-sm font-semibold bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-300 rounded-lg px-4 py-2 transition-colors cursor-pointer ${
            importing ? "opacity-50 pointer-events-none" : ""
          }`}
        >
          Import file
          <input
            type="file"
            accept=".csv,.json,text/csv,application/json"
            className="hidden"
            disabled={importing}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void runFileImport(f);
              e.target.value = "";
            }}
          />
        </label>
        <label className="flex items-center gap-2 text-sm text-gray-300 cursor-pointer">
          <input
            type="checkbox"
            checked={conflictsOnly}
            onChange={(e) => setConflictsOnly(e.target.checked)}
            className="rounded accent-amber-500"
          />
          Needs a decision
          {conflictCount > 0 && (
            <span className="text-[10px] font-bold bg-amber-900 text-amber-200 border border-amber-700 rounded-full px-2 py-0.5">
              {conflictCount}
            </span>
          )}
        </label>
        {notice && (
          <span className="text-xs text-gray-400" role="status">
            {notice}
          </span>
        )}
      </div>

      {/* ── Import outcomes ─────────────────────────────────────────── */}
      {importOutcomes.length > 0 && (
        <div className="mb-6 bg-gray-900 border border-gray-800 rounded-xl p-4">
          <h2 className="text-sm font-semibold mb-2">Last import</h2>
          <ul className="space-y-1">
            {importOutcomes.map((o) => (
              <li key={o.platform} className="text-xs text-gray-400">
                <span className="text-gray-200 font-medium">
                  {platformLabel(o.platform)}
                </span>{" "}
                —{" "}
                {o.error ? (
                  <span className="text-rose-400">{o.error}</span>
                ) : (
                  <>
                    {o.fetched} found · {o.ingested} merged
                    {o.conflicts > 0 && (
                      <span className="text-amber-400">
                        {" "}
                        · {o.conflicts} need a decision
                      </span>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* ── Hierarchy editor ────────────────────────────────────────── */}
      {showEditor && (
        <HierarchyEditor
          // Remount when the server's saved order changes so the local
          // arrow-key state never drifts from what's actually persisted.
          key={JSON.stringify(hierarchies)}
          hierarchies={hierarchies}
          onSave={saveHierarchy}
          saving={busy}
        />
      )}

      {/* ── Filters ─────────────────────────────────────────────────── */}
      <div className="mb-6 bg-gray-900/60 border border-gray-800 rounded-xl p-4">
        {/* Live counts: the filters' effect at a glance, without
            scrolling to the bottom "Load more" block. */}
        <p className="mb-3 text-xs text-gray-500" aria-live="polite">
          <span className="font-semibold text-gray-300">{filtered.length}</span>{" "}
          of{" "}
          <span className="font-semibold text-gray-300">{entries.length}</span>{" "}
          titles match
          {page > 1 && filtered.length > visible.length
            ? ` · showing first ${visible.length}`
            : ""}
        </p>
        {/* Grid (not flex): stacks 1-up on phones, 2/3/4-up as the
            viewport grows — predictable without media-query classes. */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 items-end">
          <label className="flex flex-col gap-1 text-xs text-gray-400 sm:col-span-2 lg:col-span-3 xl:col-span-4">
            <span>Search (english · romaji · 日本語)</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Title…"
              className="bg-gray-950 border border-gray-800 text-gray-200 text-sm rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-600"
            />
          </label>
          <FilterSelect
            label="Kind"
            options={[
              { value: "anime", label: "Anime" },
              { value: "manga", label: "Manga" },
            ]}
            sel={cat.kind.sel}
            excl={cat.kind.excl}
            onChange={(sel) => setCatPart("kind", { sel })}
            onToggleExclude={() => setCatPart("kind", { excl: !cat.kind.excl })}
          />
          <FilterSelect
            label="Status"
            options={[
              { value: "planned", label: "Planned" },
              { value: "watching", label: "Watching / Reading" },
              { value: "completed", label: "Completed" },
              { value: "paused", label: "On hold" },
              { value: "dropped", label: "Dropped" },
            ]}
            sel={cat.status.sel}
            excl={cat.status.excl}
            onChange={(sel) => setCatPart("status", { sel })}
            onToggleExclude={() =>
              setCatPart("status", { excl: !cat.status.excl })
            }
          />
          <FilterSelect
            label="Genre"
            options={facets.genres.map((g) => ({ value: g, label: g }))}
            sel={cat.genre.sel}
            excl={cat.genre.excl}
            onChange={(sel) => setCatPart("genre", { sel })}
            onToggleExclude={() =>
              setCatPart("genre", { excl: !cat.genre.excl })
            }
          />
          <FilterSelect
            label="Season"
            options={facets.seasons.map((v) => ({
              value: v,
              label: SEASON_LABELS[v] ?? v,
            }))}
            sel={cat.season.sel}
            excl={cat.season.excl}
            onChange={(sel) => setCatPart("season", { sel })}
            onToggleExclude={() =>
              setCatPart("season", { excl: !cat.season.excl })
            }
          />
          <FilterSelect
            label="Year"
            options={facets.years.map((y) => ({
              value: String(y),
              label: String(y),
            }))}
            sel={cat.year.sel}
            excl={cat.year.excl}
            onChange={(sel) => setCatPart("year", { sel })}
            onToggleExclude={() => setCatPart("year", { excl: !cat.year.excl })}
          />
          <FilterSelect
            label="Format"
            options={facets.formats.map((f) => ({
              value: f,
              label: readableSubtype(null, f, null) ?? f,
            }))}
            sel={cat.format.sel}
            excl={cat.format.excl}
            onChange={(sel) => setCatPart("format", { sel })}
            onToggleExclude={() =>
              setCatPart("format", { excl: !cat.format.excl })
            }
          />
          <FilterSelect
            label="Content"
            options={[
              { value: "sfw", label: "SFW only" },
              { value: "adult", label: "18+ only" },
            ]}
            sel={cat.content.sel}
            excl={cat.content.excl}
            onChange={(sel) => setCatPart("content", { sel })}
            onToggleExclude={() =>
              setCatPart("content", { excl: !cat.content.excl })
            }
          />
          <ToolbarSelect
            label="Sort by"
            value={sort}
            onChange={setSort}
            options={[
              { value: "updated", label: "Recently updated" },
              { value: "title", label: "Title A–Z" },
              { value: "progress", label: "Most progress" },
              { value: "score", label: "Highest score" },
              { value: "year", label: "Newest year" },
              { value: "yearAsc", label: "Oldest year" },
            ]}
          />
          <ToolbarSelect
            label="Group by"
            value={group}
            onChange={setGroup}
            options={[
              { value: "none", label: "No grouping" },
              { value: "genre", label: "Genre" },
              { value: "season", label: "Season" },
              { value: "format", label: "Format / type" },
              { value: "status", label: "Status" },
              { value: "year", label: "Year" },
            ]}
          />
        </div>
      </div>

      {/* ── Bulk action bar (selection mode) ────────────────────────── */}
      {selectMode && selectedIds.size > 0 && (
        <div className="mb-6 bg-indigo-950/40 border border-indigo-800 rounded-xl p-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm font-semibold text-indigo-200">
              {selectedIds.size} selected
            </span>
            <select
              aria-label="Bulk status"
              value={bulkStatus}
              onChange={(ev) => setBulkStatus(ev.target.value)}
              disabled={bulkBusy}
              className="bg-gray-950 border border-gray-700 text-gray-200 text-xs rounded-lg px-2 py-1.5 [color-scheme:dark]"
            >
              <option value="">Status — keep current</option>
              {["planned", "watching", "completed", "paused", "dropped"].map(
                (s) => (
                  <option key={s} value={s}>
                    {statusLabel(s, "anime")}
                  </option>
                ),
              )}
            </select>
            <input
              type="number"
              min={0}
              max={10}
              step={0.5}
              inputMode="decimal"
              aria-label="Bulk score"
              placeholder="Score (0–10)"
              value={bulkScore}
              onChange={(ev) => setBulkScore(ev.target.value)}
              disabled={bulkBusy}
              className="w-28 bg-gray-950 border border-gray-700 text-gray-200 text-xs rounded-lg px-2 py-1.5"
            />
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void applyBulk()}
              className="text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg px-3 py-1.5 transition-colors disabled:opacity-50"
            >
              {bulkBusy ? "Applying…" : "Apply to selected"}
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => setSelectedIds(new Set())}
              className="text-xs font-semibold bg-gray-900 hover:bg-gray-800 border border-gray-700 text-gray-300 rounded-lg px-3 py-1.5 transition-colors"
            >
              Clear selection
            </button>
          </div>
          <p className="mt-2 text-[11px] text-indigo-300/70">
            Blank fields stay as they are. Bulk edits update your record;
            providers catch up on the next import or sync (no per-provider
            fan-out from a bulk click).
          </p>
        </div>
      )}

      {/* ── Incremental window ─────────────────────────────────────── */}
      {filtered.length > visible.length && (
        <div className="flex items-center justify-center gap-3 mb-8">
          <span className="text-xs text-gray-500">
            Showing {visible.length} of {filtered.length} titles
          </span>
          <button
            type="button"
            onClick={() => setPage((p) => p + 1)}
            className="text-xs font-semibold bg-gray-800 hover:bg-gray-700 border border-gray-700 text-gray-300 px-4 py-2 rounded-lg transition-colors"
          >
            Load more
          </button>
        </div>
      )}

      {/* ── Entries ─────────────────────────────────────────────────── */}
      {filtered.length === 0 ? (
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-8 text-center">
          <p className="text-gray-300 font-medium mb-1">
            {entries.length === 0
              ? "Your record is empty"
              : "Nothing matches those filters"}
          </p>
          <p className="text-sm text-gray-500">
            {entries.length === 0
              ? "Connect a tracker on the dashboard, then hit “Import all libraries” to build your record."
              : "Loosen a filter or clear the search."}
          </p>
        </div>
      ) : (
        groups.map((g) => (
          <section key={g.key || "all"} className="mb-8">
            {g.key && (
              <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500 mb-3">
                {g.key}{" "}
                <span className="text-gray-600">({g.items.length})</span>
              </h2>
            )}
            <div className="space-y-3">
              {g.items.map((e) => (
                <article
                  key={e.id}
                  className={`bg-gray-900 border rounded-xl p-4 sm:p-5 transition-colors ${
                    selectedIds.has(e.id)
                      ? "border-indigo-600 ring-1 ring-indigo-700"
                      : "border-gray-800"
                  }`}
                >
                  <div className="flex flex-wrap items-start gap-3">
                    {selectMode && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${e.title} for bulk edit`}
                        checked={selectedIds.has(e.id)}
                        onChange={(ev) =>
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (ev.target.checked) next.add(e.id);
                            else next.delete(e.id);
                            return next;
                          })
                        }
                        className="mt-1 rounded accent-indigo-500 shrink-0"
                      />
                    )}
                    {/* Cover — provider CDNs are unbounded, so a plain
                        lazy <img> beats next/image's remote allowlist. */}
                    {e.coverUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- covers come from arbitrary provider CDNs (AniList/Kitsu/Simkl/…); next/image would need an allowlist we can't enumerate
                      <img
                        src={e.coverUrl}
                        alt=""
                        loading="lazy"
                        onError={onCoverError}
                        className="hidden sm:block w-12 h-16 object-cover rounded-md border border-gray-800 bg-gray-950 shrink-0"
                      />
                    ) : (
                      <div
                        aria-hidden
                        className="hidden sm:flex w-12 h-16 items-center justify-center rounded-md border border-gray-800 bg-gray-950 text-gray-600 font-bold shrink-0"
                      >
                        {e.title.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="flex-1 min-w-[220px] flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        {/* Primary title + the three name forms */}
                        <h3 className="font-semibold text-gray-100 truncate">
                          {e.title}
                        </h3>
                        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-gray-400">
                          {e.titleEnglish && (
                            <span>
                              <span className="text-gray-500">EN </span>
                              {e.titleEnglish}
                            </span>
                          )}
                          {e.titleRomaji && (
                            <span>
                              <span className="text-gray-500">Romaji </span>
                              {e.titleRomaji}
                            </span>
                          )}
                          {e.titleJapanese && (
                            <span className="font-medium">
                              <span className="text-gray-500">日本語 </span>
                              {e.titleJapanese}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                        {/* Quick status — one click; saves through the same
                            update + fan-out path as the full edit panel. */}
                        <select
                          aria-label={`Status for ${e.title}`}
                          value={e.status ?? ""}
                          disabled={quickBusyId != null}
                          onChange={(ev) =>
                            quickUpdate(
                              e,
                              { status: ev.target.value },
                              `Status → ${statusLabel(ev.target.value, e.kind)}`,
                            )
                          }
                          className={`text-[11px] font-semibold border rounded-full px-2 py-1 cursor-pointer disabled:opacity-50 [color-scheme:dark] ${
                            STATUS_COLORS[e.status ?? ""] ??
                            "bg-gray-800 text-gray-300 border-gray-700"
                          }`}
                        >
                          {e.status == null && (
                            <option value="" disabled>
                              No status
                            </option>
                          )}
                          {STATUS_OPTIONS.map((st) => (
                            <option key={st} value={st}>
                              {statusLabel(st, e.kind)}
                            </option>
                          ))}
                        </select>
                        {/* Progress stepper — mark the episode/chapter you
                            are on; clamped by lib/library/progress. */}
                        <div
                          className="flex items-center border border-gray-700 rounded-md overflow-hidden text-sm font-mono bg-gray-950"
                          title="Mark the episode you're on — saves and syncs to every platform"
                        >
                          <button
                            type="button"
                            aria-label={`Previous ${e.kind === "manga" ? "chapter" : "episode"} for ${e.title}`}
                            disabled={quickBusyId != null}
                            onClick={() => stepEntry(e, -1)}
                            className="px-2 py-1 text-gray-400 hover:bg-gray-800 hover:text-gray-200 disabled:opacity-40 transition-colors"
                          >
                            −
                          </button>
                          <span className="px-1.5 py-1 text-gray-300 whitespace-nowrap">
                            {stepperLabel(e)}
                          </span>
                          <button
                            type="button"
                            aria-label={`Next ${e.kind === "manga" ? "chapter" : "episode"} for ${e.title}`}
                            disabled={quickBusyId != null}
                            onClick={() => stepEntry(e, 1)}
                            className="px-2 py-1 text-gray-400 hover:bg-gray-800 hover:text-gray-200 disabled:opacity-40 transition-colors"
                          >
                            +
                          </button>
                        </div>
                        {e.kind === "manga" && e.volume != null && (
                          <span className="text-sm font-mono text-gray-400">
                            Vol. {e.volume}
                          </span>
                        )}
                        {e.score != null && (
                          <span className="text-sm text-amber-300">
                            ★ {e.score}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            editingId === e.id
                              ? setEditingId(null)
                              : openEdit(e)
                          }
                          aria-expanded={editingId === e.id}
                          className="text-xs font-semibold bg-gray-800 hover:bg-gray-700 border border-gray-700 text-gray-300 px-2.5 py-1 rounded-md transition-colors"
                        >
                          {editingId === e.id ? "Close" : "Edit"}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Facet chips */}
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <span className="text-[10px] uppercase tracking-wide bg-gray-800 text-gray-400 rounded px-2 py-0.5">
                      {e.kind === "manga" ? "Manga" : "Anime"}
                    </span>
                    {e.format && (
                      <span className="text-[10px] uppercase tracking-wide bg-gray-800 text-gray-400 rounded px-2 py-0.5">
                        {readableSubtype(e.kind, e.format, e.country)}
                      </span>
                    )}
                    {e.season && (
                      <span className="text-[10px] uppercase tracking-wide bg-gray-800 text-gray-400 rounded px-2 py-0.5">
                        {SEASON_LABELS[e.season] ?? e.season}
                        {e.year ? ` ${e.year}` : ""}
                      </span>
                    )}
                    {!e.season && e.year != null && (
                      <span className="text-[10px] uppercase tracking-wide bg-gray-800 text-gray-400 rounded px-2 py-0.5">
                        {e.year}
                      </span>
                    )}
                    {e.genres.slice(0, 6).map((g2) => (
                      <span
                        key={g2}
                        className="text-[10px] bg-indigo-950/70 text-indigo-300 border border-indigo-900 rounded px-2 py-0.5"
                      >
                        {g2}
                      </span>
                    ))}
                    {e.customHierarchy.length > 0 && (
                      <span
                        className="text-[10px] bg-purple-950/70 text-purple-300 border border-purple-900 rounded px-2 py-0.5"
                        title={`Pinned order: ${e.customHierarchy
                          .map(platformLabel)
                          .join(" → ")}`}
                      >
                        pinned: {platformLabel(e.customHierarchy[0])} first
                      </span>
                    )}
                  </div>

                  {/* Per-platform snapshots */}
                  {e.states.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-gray-800/70">
                      <div className="flex flex-wrap gap-2">
                        {e.states.map((s) => (
                          <div
                            key={s.platform}
                            className="bg-gray-950/70 border border-gray-800 rounded-lg px-2.5 py-1.5 text-[11px]"
                            title={`Last update: ${formatDate(
                              s.progressAt ?? s.updatedAt,
                            )}`}
                          >
                            <span className="font-semibold text-gray-300">
                              {platformLabel(s.platform)}
                            </span>
                            <span className="text-gray-500"> · </span>
                            <span className="text-gray-400">
                              {statusLabel(s.status, e.kind)}
                              {e.kind === "manga"
                                ? s.chapter != null
                                  ? ` · Ch. ${s.chapter}`
                                  : ""
                                : s.episode != null
                                  ? ` · Ep. ${s.episode}`
                                  : ""}
                              {s.score != null ? ` · ★${s.score}` : ""}
                            </span>
                            {s.platform === e.progressSource && (
                              <span
                                className="ml-1 text-indigo-400"
                                title="Currently trusted as the record"
                              >
                                ●
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                      <p className="mt-1.5 text-[10px] text-gray-600">
                        ● = current record source · last change{" "}
                        {formatDate(e.progressAt)}
                      </p>
                    </div>
                  )}

                  {/* Inline edit — manual correction of the record;
                      saving fans the new truth out to every platform. */}
                  {editingId === e.id && (
                    <div className="mt-3 pt-3 border-t border-gray-800">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <label className="flex flex-col gap-1 text-xs text-gray-400">
                          Status
                          <select
                            value={editSet.status}
                            onChange={(ev) =>
                              setEditSet((p) => ({
                                ...p,
                                status: ev.target.value,
                              }))
                            }
                            className="bg-gray-950 border border-gray-800 text-gray-200 text-sm rounded-lg px-3 py-2"
                          >
                            {STATUS_OPTIONS.map((st) => (
                              <option key={st} value={st}>
                                {statusLabel(st, e.kind)}
                              </option>
                            ))}
                          </select>
                        </label>
                        {e.kind === "anime" ? (
                          <label className="flex flex-col gap-1 text-xs text-gray-400">
                            Episode
                            <input
                              type="number"
                              min={0}
                              inputMode="numeric"
                              value={editSet.episode}
                              placeholder={
                                e.totalEpisodes != null
                                  ? `of ${e.totalEpisodes}`
                                  : "current"
                              }
                              onChange={(ev) =>
                                setEditSet((p) => ({
                                  ...p,
                                  episode: ev.target.value,
                                }))
                              }
                              className="bg-gray-950 border border-gray-800 text-gray-200 text-sm rounded-lg px-3 py-2"
                            />
                          </label>
                        ) : (
                          <>
                            <label className="flex flex-col gap-1 text-xs text-gray-400">
                              Chapter
                              <input
                                type="number"
                                min={0}
                                inputMode="numeric"
                                value={editSet.chapter}
                                placeholder={
                                  e.totalChapters != null
                                    ? `of ${e.totalChapters}`
                                    : "current"
                                }
                                onChange={(ev) =>
                                  setEditSet((p) => ({
                                    ...p,
                                    chapter: ev.target.value,
                                  }))
                                }
                                className="bg-gray-950 border border-gray-800 text-gray-200 text-sm rounded-lg px-3 py-2"
                              />
                            </label>
                            <label className="flex flex-col gap-1 text-xs text-gray-400">
                              Volume
                              <input
                                type="number"
                                min={0}
                                inputMode="numeric"
                                value={editSet.volume}
                                placeholder={
                                  e.totalVolumes != null
                                    ? `of ${e.totalVolumes}`
                                    : "current"
                                }
                                onChange={(ev) =>
                                  setEditSet((p) => ({
                                    ...p,
                                    volume: ev.target.value,
                                  }))
                                }
                                className="bg-gray-950 border border-gray-800 text-gray-200 text-sm rounded-lg px-3 py-2"
                              />
                            </label>
                          </>
                        )}
                        <label className="flex flex-col gap-1 text-xs text-gray-400">
                          Score (0-10)
                          <input
                            type="number"
                            min={0}
                            max={10}
                            step={0.5}
                            inputMode="decimal"
                            value={editSet.score}
                            placeholder="—"
                            onChange={(ev) =>
                              setEditSet((p) => ({
                                ...p,
                                score: ev.target.value,
                              }))
                            }
                            className="bg-gray-950 border border-gray-800 text-gray-200 text-sm rounded-lg px-3 py-2"
                          />
                        </label>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={editBusy}
                          onClick={() => saveEdit(e)}
                          className="text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white px-3 py-1.5 rounded-md transition-colors"
                        >
                          {editBusy ? "Saving…" : "Save & sync"}
                        </button>
                        <button
                          type="button"
                          disabled={editBusy}
                          onClick={() => setEditingId(null)}
                          className="text-xs font-semibold bg-gray-800 hover:bg-gray-700 border border-gray-700 text-gray-300 px-3 py-1.5 rounded-md transition-colors"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={editBusy}
                          onClick={() => removeEntry(e)}
                          className="text-xs font-semibold bg-rose-950 hover:bg-rose-900 border border-rose-900 text-rose-300 px-3 py-1.5 rounded-md transition-colors ml-auto"
                        >
                          Remove from library
                        </button>
                      </div>
                      <p className="mt-2 text-[10px] text-gray-600">
                        Saves as the newest update (source: web) and pushes it
                        to every connected platform this title lives on.
                      </p>
                    </div>
                  )}

                  {/* Ask-user escalation */}
                  {e.needsDecision && (
                    <ConflictPrompt
                      entry={e}
                      busy={resolveBusy}
                      onChoose={(p) => resolveChoice(e.id, p)}
                    />
                  )}
                </article>
              ))}
            </div>
          </section>
        ))
      )}

      {/* Preference hint (defaults are MAL-first until edited) */}
      {preferences.anime.length === 0 &&
        preferences.manga.length === 0 &&
        !showEditor && (
          <p className="text-xs text-gray-600 mt-6">
            Hierarchy defaults to MyAnimeList-first for both kinds — use “Edit
            hierarchy” to make it yours.
          </p>
        )}
    </div>
  );
}
