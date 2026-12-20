// Timestamp-driven conflict resolution — pure functions, no I/O, no clock
// reads beyond parsing the timestamps the surfaces already recorded.
//
// Design (from the Otaku Sync spec): every surface writes timestamped updates,
// so editing Chapter 42 offline on your phone and Episode 8 on desktop later
// resolves cleanly into one synced state. That is a PER-FIELD merge: each
// field keeps the mutation with the latest `updatedAt` among the mutations
// that set it. Ties break on mutation id so the result never depends on the
// order mutations arrive in (network replay, queue flush, whatever).

import type {
  ProgressFields,
  ProgressMutation,
  ResolvedProgress,
} from "./types.ts";

const FIELD_KEYS = ["episode", "chapter", "volume", "status"] as const;

/** Correlated write: lets a union key + union value type-check together. */
function assignField<K extends keyof ProgressFields>(
  target: ProgressFields,
  key: K,
  value: ProgressFields[K],
): void {
  target[key] = value;
}

/** Parse an ISO-8601 timestamp, throwing on anything unparseable. */
export function parseInstant(iso: string): number {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid timestamp: ${JSON.stringify(iso)}`);
  }
  return ms;
}

/**
 * Total order over mutations: later `updatedAt` wins; equal timestamps break
 * on `id` (lexicographic) so comparisons are deterministic and antisymmetric.
 */
export function compareMutations(
  a: ProgressMutation,
  b: ProgressMutation,
): number {
  const at = parseInstant(a.updatedAt);
  const bt = parseInstant(b.updatedAt);
  if (at !== bt) return at - bt;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

/** Latest mutation wins; throws on an empty list or any invalid timestamp. */
export function pickWinner(
  mutations: readonly ProgressMutation[],
): ProgressMutation {
  if (mutations.length === 0) {
    throw new Error("pickWinner requires at least one mutation");
  }
  // Validate every timestamp up front: a single-element input never reaches
  // compareMutations, so parsing only inside the reduction would miss it.
  for (const m of mutations) parseInstant(m.updatedAt);
  return mutations.reduce((best, m) =>
    compareMutations(m, best) > 0 ? m : best,
  );
}

/**
 * Merge mutations into one resolved record per (platform, externalId, kind).
 * Per field: the latest mutation that SET that field supplies the value.
 * Mutations with no set fields are ignored; invalid timestamps throw.
 */
export function resolveConflicts(
  mutations: readonly ProgressMutation[],
): ResolvedProgress[] {
  type Group = {
    platform: ResolvedProgress["platform"];
    externalId: string;
    kind: ResolvedProgress["kind"];
    byField: Map<(typeof FIELD_KEYS)[number], ProgressMutation[]>;
  };
  const groups = new Map<string, Group>();

  for (const m of mutations) {
    parseInstant(m.updatedAt); // reject malformed input early
    const key = `${m.platform}\u0000${m.externalId}\u0000${m.kind}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        platform: m.platform,
        externalId: m.externalId,
        kind: m.kind,
        byField: new Map(),
      };
      groups.set(key, group);
    }
    for (const field of FIELD_KEYS) {
      const value = m.set[field];
      if (value === undefined) continue;
      const list = group.byField.get(field) ?? [];
      list.push(m);
      group.byField.set(field, list);
    }
  }

  const resolved: ResolvedProgress[] = [];
  for (const group of groups.values()) {
    const values: ProgressFields = {};
    const sources: ResolvedProgress["sources"] = {};
    for (const field of FIELD_KEYS) {
      const candidates = group.byField.get(field);
      if (!candidates || candidates.length === 0) continue;
      const winner = pickWinner(candidates);
      const value = winner.set[field];
      if (value === undefined) continue; // unreachable: field only listed when set
      assignField(values, field, value);
      sources[field] = winner.id;
    }
    resolved.push({
      platform: group.platform,
      externalId: group.externalId,
      kind: group.kind,
      values,
      sources,
    });
  }
  // Stable output order regardless of input order (Map preserves first-seen
  // key order; sort for determinism across differently-ordered inputs).
  resolved.sort(
    (a, b) =>
      a.platform.localeCompare(b.platform) ||
      a.externalId.localeCompare(b.externalId) ||
      a.kind.localeCompare(b.kind),
  );
  return resolved;
}
