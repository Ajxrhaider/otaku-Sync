"use client";
// apps/web/src/app/discover/discover-view.tsx
//
// The interactive half of /discover: debounced search against
// /api/catalog/search (AniList via our server, 60s cache, 30/min per
// user) and an Add button per result that POSTs /api/library/add.
// After a successful add the card flips to "In library" — the title
// is now a first-class record with the quick status/progress controls
// waiting on /library. Failures land in the notice bar; one add at a
// time per card (busyId), never one add for the whole page.
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { CatalogItem } from "@/lib/catalog/anilist";
import { onCoverError } from "@/lib/cover-placeholder";

const KIND_LABEL: Record<string, string> = {
  anime: "Anime",
  manga: "Manga",
};

/** Provider word → short chip: RELEASING → "Releasing". */
function mediaStatusLabel(status: string | null): string | null {
  if (!status) return null;
  return status.charAt(0) + status.slice(1).toLowerCase();
}

export function DiscoverView() {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"anime" | "manga">("anime");
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** externalIds added this session → flip cards to "In library". */
  const [added, setAdded] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const reqSeq = useRef(0);

  // Debounced search: 400ms after typing settles, ≥2 chars, latest
  // keystrokes win (reqSeq drops stale responses arriving out of order).
  // Shared by the debounce timer AND the form's Enter/submit path so
  // pressing Enter searches immediately (the pending debounce is
  // cancelled; any in-flight debounce response is dropped by the seq
  // guard because submit's request is newer).
  const runSearch = useCallback(async (raw: string, k: "anime" | "manga") => {
    const q = raw.trim();
    if (q.length < 2) {
      setItems([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const seq = ++reqSeq.current;
    try {
      const res = await fetch(
        `/api/catalog/search?q=${encodeURIComponent(q)}&type=${k}`,
      );
      const data = (await res.json().catch(() => ({}))) as {
        items?: CatalogItem[];
        error?: string;
      };
      if (seq !== reqSeq.current) return; // stale — a newer search won
      if (res.ok) {
        setItems(data.items ?? []);
        setNotice(null);
      } else {
        setItems([]);
        setNotice(data.error ?? "Search failed");
      }
    } catch {
      if (seq === reqSeq.current) {
        setItems([]);
        setNotice("Search failed — check your connection");
      }
    } finally {
      if (seq === reqSeq.current) setSearching(false);
    }
  }, []);

  // The pending debounce timer lives in a ref so Enter/submit can cancel
  // it — otherwise the 400ms timer fires right after the manual search.
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const q = query.trim();
    // Every setState lives INSIDE the timer callback — React's
    // hooks lint forbids synchronous setState in the effect body.
    const timer = setTimeout(() => void runSearch(q, kind), 400);
    debounceRef.current = timer;
    return () => clearTimeout(timer);
  }, [query, kind, runSearch]);

  /** Add one catalog result to the library (one card at a time). */
  async function addTitle(item: CatalogItem) {
    if (busyId != null || added[item.externalId]) return;
    setBusyId(item.externalId);
    try {
      const res = await fetch("/api/library/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, catalog: item }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        created?: boolean;
        entryId?: string;
        error?: string;
      };
      if (res.ok && data.entryId) {
        setAdded((p) => ({ ...p, [item.externalId]: data.entryId! }));
        setNotice(
          data.created
            ? `Added “${item.title}” — set a status on it in your Library.`
            : `“${item.title}” was already in your Library.`,
        );
      } else {
        setNotice(data.error ?? "Could not add this title");
      }
    } catch {
      setNotice("Could not add this title");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      {/* Search bar + kind toggle. A real form: Enter (or the button)
          submits immediately instead of waiting out the 400ms debounce. */}
      <form
        className="flex flex-col sm:flex-row gap-3 mb-6"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (debounceRef.current) clearTimeout(debounceRef.current);
          void runSearch(query, kind);
        }}
      >
        <div className="relative flex-1">
          <input
            type="search"
            value={query}
            onChange={(ev) => setQuery(ev.target.value)}
            placeholder="Search by title — e.g. Frieren, ワンピース, One Piece…"
            aria-label="Search the anime and manga catalog"
            className="w-full bg-gray-950 border border-gray-800 text-gray-100 placeholder-gray-600 rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:border-indigo-600"
          />
          {searching && (
            <span
              aria-hidden
              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-500"
            >
              searching…
            </span>
          )}
        </div>
        <button
          type="submit"
          className="bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold px-4 py-2.5 rounded-lg transition-colors sm:order-2"
        >
          Search
        </button>
        <div
          role="group"
          aria-label="Catalog kind"
          className="flex border border-gray-800 rounded-lg overflow-hidden self-start"
        >
          {(["anime", "manga"] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              aria-pressed={kind === k}
              className={`px-4 py-2.5 text-sm font-semibold transition-colors ${
                kind === k
                  ? "bg-indigo-600 text-white"
                  : "bg-gray-950 text-gray-400 hover:bg-gray-900"
              }`}
            >
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
      </form>

      {/* Notice bar — add results and upstream errors */}
      {notice && (
        <p
          role="status"
          className="text-sm text-indigo-300 bg-indigo-950/40 border border-indigo-900 rounded-lg px-4 py-2.5 mb-5 flex items-center justify-between gap-3"
        >
          <span>{notice}</span>
          {Object.keys(added).length > 0 && (
            <Link
              href="/library"
              className="text-xs font-semibold text-indigo-200 underline shrink-0"
            >
              Open Library →
            </Link>
          )}
        </p>
      )}

      {/* Results grid */}
      {items.length > 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {items.map((item) => {
            const inLibrary = added[item.externalId] != null;
            const busy = busyId === item.externalId;
            return (
              <div
                key={item.externalId}
                className="bg-gray-900 border border-gray-800 rounded-xl overflow-hidden flex flex-col"
              >
                <div className="relative aspect-[2/3] bg-gray-950">
                  {item.coverUrl ? (
                    // Lazy plain <img>: the catalog CDN is remote and
                    // covers are above-the-fold wallpaper, not layout —
                    // same reasoning as the library cards.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.coverUrl}
                      alt=""
                      loading="lazy"
                      onError={onCoverError}
                      className="absolute inset-0 w-full h-full object-cover"
                    />
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center text-3xl text-gray-700 font-bold">
                      {item.title.charAt(0).toUpperCase()}
                    </div>
                  )}
                  {item.averageScore != null && (
                    <span className="absolute top-2 right-2 text-[11px] font-semibold bg-black/75 text-amber-300 rounded px-1.5 py-0.5">
                      ★ {(item.averageScore / 10).toFixed(1)}
                    </span>
                  )}
                </div>
                <div className="p-3 flex flex-col gap-2 flex-1">
                  <div className="min-w-0">
                    <h3
                      className="text-sm font-semibold text-gray-100 truncate"
                      title={item.title}
                    >
                      {item.title}
                    </h3>
                    {item.titleRomaji && item.titleRomaji !== item.title && (
                      <p
                        className="text-[11px] text-gray-500 truncate"
                        title={item.titleRomaji}
                      >
                        {item.titleRomaji}
                      </p>
                    )}
                    {item.titleJapanese && (
                      <p
                        className="text-[11px] text-gray-400 truncate"
                        title={item.titleJapanese}
                      >
                        {item.titleJapanese}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {item.format && (
                      <span className="text-[10px] uppercase tracking-wide bg-gray-800 text-gray-400 rounded px-1.5 py-0.5">
                        {item.format}
                      </span>
                    )}
                    {item.year != null && (
                      <span className="text-[10px] bg-gray-800 text-gray-400 rounded px-1.5 py-0.5">
                        {item.year}
                      </span>
                    )}
                    {(item.episodes != null || item.chapters != null) && (
                      <span className="text-[10px] bg-gray-800 text-gray-400 rounded px-1.5 py-0.5">
                        {item.kind === "manga"
                          ? item.chapters != null
                            ? `${item.chapters} ch`
                            : null
                          : item.episodes != null
                            ? `${item.episodes} ep`
                            : null}
                      </span>
                    )}
                    {mediaStatusLabel(item.mediaStatus) && (
                      <span className="text-[10px] bg-gray-800 text-gray-400 rounded px-1.5 py-0.5">
                        {mediaStatusLabel(item.mediaStatus)}
                      </span>
                    )}
                  </div>
                  {item.description && (
                    <p className="text-[11px] text-gray-500 line-clamp-3">
                      {item.description}
                    </p>
                  )}
                  <div className="mt-auto pt-1">
                    {inLibrary ? (
                      <Link
                        href="/library"
                        className="block text-center text-xs font-semibold bg-emerald-950/70 border border-emerald-900 text-emerald-300 px-3 py-2 rounded-lg"
                      >
                        ✓ In library
                      </Link>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => addTitle(item)}
                        className="w-full text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white px-3 py-2 rounded-lg transition-colors"
                      >
                        {busy ? "Adding…" : "＋ Add to library"}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        !searching && (
          <p className="text-sm text-gray-600 text-center py-16">
            {query.trim().length >= 2
              ? "No results — try another title."
              : "Start typing a title to search the catalog."}
          </p>
        )
      )}
    </div>
  );
}
