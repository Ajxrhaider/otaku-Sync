// apps/web/src/app/api/auth/[...nextauth]/route.ts
//
// Auth.js v5 catch-all route handler: every /api/auth/* request
// (signin, signout, callback, session, csrf) is dispatched to the
// handlers exported by @/auth. Both GET and POST are required by the
// convention — removing either breaks sign-in or callback redirects.
import { handlers } from "@/auth";

export const { GET, POST } = handlers;
