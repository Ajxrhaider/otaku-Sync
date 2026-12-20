// apps/web/src/app/api/connect/anilist/callback/route.ts
//
// AniList OAuth callback: exchanges the temporary `code` for an access
// token, resolves the viewer's username, persists the credential, and
// returns to the dashboard with ?connected=anilist (which renders the
// success banner). Credentials go through the unified upsert so they land
// in whichever storage backend the deployment has (raw table, Prisma, or
// both — see lib/trackers.ts).
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { upsertTrackerCredential } from "@/lib/trackers";

export async function GET(request: NextRequest) {
  const session = await auth();

  // Guard: the OAuth flow must have started from a signed-in browser.
  if (!session?.user?.id) {
    return NextResponse.json(
      { error: "Unauthorized. Please log in first." },
      { status: 401 },
    );
  }

  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");

  if (!code) {
    return NextResponse.json(
      { error: "No authorization code returned from AniList" },
      { status: 400 },
    );
  }

  try {
    // 1) Exchange the temporary code for a permanent access token.
    const clientId = process.env.ANILIST_CLIENT_ID;
    const clientSecret = process.env.ANILIST_CLIENT_SECRET;
    const appUrl = process.env.NEXT_PUBLIC_APP_URL;
    if (!clientId || !clientSecret || !appUrl) {
      throw new Error("AniList OAuth is not configured");
    }

    const tokenResponse = await fetch("https://anilist.co/api/v2/oauth/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        grant_type: "authorization_code",
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: `${appUrl}/api/connect/anilist/callback`,
        code,
      }),
    });

    const tokenData = await tokenResponse.json();

    if (!tokenResponse.ok) {
      // AniList's error text is safe to log, not to return to the client.
      console.error("[connect/anilist] token exchange failed:", tokenData);
      throw new Error("token exchange failed");
    }

    const accessToken = tokenData.access_token;

    // 2) Resolve who this token belongs to (display name).
    const viewerQuery = `
      query {
        Viewer {
          name
        }
      }
    `;

    const userResponse = await fetch("https://graphql.anilist.co", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ query: viewerQuery }),
    });

    const userData = await userResponse.json();
    const anilistUsername = userData.data?.Viewer?.name || "Unknown User";

    // 3) Persist the credential (unified upsert — raw + Prisma best-effort).
    await upsertTrackerCredential({
      userId: session.user.id,
      platform: "anilist",
      accessToken,
      username: anilistUsername,
    });

    // 4) Return to the dashboard; the query param triggers the banner.
    return NextResponse.redirect(`${appUrl}/dashboard?connected=anilist`);
  } catch (error) {
    // Log the real cause server-side; the client gets a generic message
    // (no stack traces, no provider payloads — see the error-handling rule).
    console.error("[connect/anilist] connection error:", error);
    return NextResponse.json(
      { error: "Could not complete AniList connection" },
      { status: 500 },
    );
  }
}
