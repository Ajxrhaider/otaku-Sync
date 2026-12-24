"use client";

// apps/web/src/app/library/filter-select.tsx
//
// Multi-select toolbar filter with a per-filter include/exclude mode:
// click the value button → check several values; hit ≠ to flip to
// "everything EXCEPT these" (e.g. show all seasons but winter+spring).
// Empty selection = no restriction. Close on outside click; keyboard
// reachable via native checkboxes.
import { useEffect, useRef, useState } from "react";

export interface FilterSelectProps {
  label: string;
  options: Array<{ value: string; label: string }>;
  sel: string[];
  excl: boolean;
  onChange: (sel: string[]) => void;
  onToggleExclude: () => void;
}

export function FilterSelect({
  label,
  options,
  sel,
  excl,
  onChange,
  onToggleExclude,
}: FilterSelectProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const toggleValue = (v: string) =>
    onChange(sel.includes(v) ? sel.filter((x) => x !== v) : [...sel, v]);

  const labelFor = (v: string) =>
    options.find((o) => o.value === v)?.label ?? v;
  const summary = sel.length === 0 ? "Any" : sel.map(labelFor).join(", ");
  const active = sel.length > 0;

  return (
    <div
      ref={rootRef}
      className="relative flex flex-col gap-1 text-xs text-gray-400"
    >
      <span className="flex items-center gap-1.5">
        {label}
        <button
          type="button"
          aria-pressed={excl}
          aria-label={`${label}: switch to ${excl ? "include" : "exclude"} mode`}
          onClick={onToggleExclude}
          title={
            excl
              ? "Exclude mode — everything EXCEPT the selected values"
              : "Include mode — only the selected values"
          }
          className={`px-1.5 py-px rounded border text-[11px] font-bold leading-none transition-colors ${
            excl
              ? "border-rose-700 bg-rose-950 text-rose-300"
              : "border-gray-700 bg-gray-900 text-gray-500 hover:text-gray-300"
          }`}
        >
          ≠
        </button>
      </span>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`flex items-center justify-between gap-2 text-left bg-gray-900 border text-sm rounded-lg px-3 py-2 min-w-[9rem] focus:outline-none focus:ring-2 focus:ring-indigo-600 ${
          active
            ? excl
              ? "border-rose-800 text-rose-200"
              : "border-indigo-700 text-indigo-200"
            : "border-gray-800 text-gray-200"
        }`}
      >
        <span className="truncate">
          {excl && active ? `Except ${summary}` : summary}
        </span>
        <span className="text-gray-500 text-xs">▾</span>
      </button>
      {open && (
        <div className="absolute z-20 top-full left-0 mt-1 w-60 bg-gray-900 border border-gray-700 rounded-lg shadow-xl shadow-black/40 p-2">
          <div className="max-h-56 overflow-y-auto flex flex-col gap-0.5">
            {options.length === 0 && (
              <p className="text-xs text-gray-500 px-1 py-1">No values yet</p>
            )}
            {options.map((o) => (
              <label
                key={o.value}
                className="flex items-center gap-2 text-sm text-gray-200 px-1.5 py-1 rounded hover:bg-gray-800 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={sel.includes(o.value)}
                  onChange={() => toggleValue(o.value)}
                  className="accent-indigo-500"
                />
                <span className="truncate">{o.label}</span>
              </label>
            ))}
          </div>
          <div className="flex gap-1.5 mt-2 pt-2 border-t border-gray-800">
            <button
              type="button"
              onClick={() => onChange([])}
              className="flex-1 text-[11px] px-2 py-1 rounded bg-gray-800 hover:bg-gray-700 text-gray-300"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="flex-1 text-[11px] px-2 py-1 rounded bg-gray-800 hover:bg-gray-700 text-gray-300"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
