// apps/web/src/app/api/sync/queue/route.ts
//
// Offline sync-queue API — the server half of the Offline Queue Playground
// on the dashboard. Mutations are validated with @otaku-sync/sync-core's
// zod schema and reconciled with its timestamp-driven, per-field conflict
// resolver (the same code mobile/desktop clients will embed).
//
// Storage lives in lib/sync-queue.ts (in-memory per instance — see the
// storage contract documented there; production will move to Postgres).
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { parseMutation } from "@otaku-sync/sync-core";
import {
  MAX_QUEUE_PER_USER,
  clearQueue,
  enqueue,
  listResolved,
  queueLength,
} from "@/lib/sync-queue";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.id;
  return NextResponse.json({
    storage: "memory",
    queued: queueLength(userId),
    resolved: listResolved(userId),
  });
}

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.id;

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // Boundary validation — throws a ZodError with human-readable issues.
  let mutation;
  try {
    mutation = parseMutation(payload);
  } catch (err) {
    const issues =
      err && typeof err === "object" && "issues" in err
        ? (err as { issues: unknown }).issues
        : undefined;
    return NextResponse.json(
      { error: "Mutation failed validation", issues },
      { status: 400 },
    );
  }

  const accepted = enqueue(userId, mutation);
  if (!accepted) {
    return NextResponse.json(
      { error: `Queue is full (max ${MAX_QUEUE_PER_USER}) — clear it first.` },
      { status: 429 },
    );
  }

  return NextResponse.json(
    {
      storage: "memory",
      queued: queueLength(userId),
      resolved: listResolved(userId),
    },
    { status: 201 },
  );
}

export async function DELETE() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  clearQueue(session.user.id);
  return NextResponse.json({ storage: "memory", queued: 0, resolved: [] });
}
