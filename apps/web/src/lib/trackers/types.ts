// apps/web/src/lib/trackers/types.ts
//
// Shared tracker-provider interfaces: the platform-adapter contract
// (authorization URL → token exchange → progress sync → library fetch)
// and the normalized user-library shape adapters return. Concrete
// adapters (AniList, MyAnimeList, …) implement TrackerProvider; callers
// depend only on these types so swapping an implementation never ripples.
export interface TrackerProvider {
  platformName: string;
  getAuthorizationUrl(): string;
  exchangeCodeForToken(
    code: string,
  ): Promise<{ accessToken: string; refreshToken?: string }>;
  syncProgress(
    token: string,
    mappedId: number,
    progress: number,
    status: string,
  ): Promise<boolean>;
  fetchUserLibrary(token: string): Promise<UserAnimeList>;
}

// Example user library return type mapping
export interface UserAnimeList {
  watching: Array<{ id: number; title: string; currentEpisode: number }>;
  planToWatch: Array<{ id: number; title: string }>;
  completed: Array<{ id: number; title: string; score: number }>;
}
