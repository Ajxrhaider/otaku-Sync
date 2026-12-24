// apps/web/src/lib/cover-placeholder.ts
//
// Provider CDNs come and go (MAL hotlink-blocks, dead URLs from old
// imports, Kitsu CDN moves). A bare <img> whose load fails renders the
// browser's broken-image artifact on every affected card — swap it for
// a neutral placeholder instead, once, without per-card React state.

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 64"><rect width="48" height="64" fill="#111827"/><path d="M19 25l11 7-11 7z" fill="#3f3f46"/></svg>`;

/** Dark 3:4 box with a play glyph — matches the card chrome. */
export const COVER_FALLBACK = `data:image/svg+xml,${encodeURIComponent(SVG)}`;

/** onError handler for cover <img> elements: swap to the placeholder. */
export function onCoverError(ev: { currentTarget: HTMLImageElement }): void {
  const img = ev.currentTarget;
  if (img.dataset.fallback === "1") return; // placeholder itself failed
  img.dataset.fallback = "1";
  img.src = COVER_FALLBACK;
}
