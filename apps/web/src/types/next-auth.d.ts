// apps/web/src/types/next-auth.d.ts
//
// Type augmentation for the session contract: `session.user.id` is the
// stable primary key (User.id) used by every authenticated route. Declared
// here so `session.user.id` type-checks across the app instead of relying
// on implicit any.
import "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      name?: string | null;
      email?: string | null;
      image?: string | null;
    };
  }
}
