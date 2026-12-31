import { useCallback, useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePrivy } from "@privy-io/react-auth";
import { useArtistProvider } from "@/providers/ArtistProvider";
import { useUserProvider } from "@/providers/UserProvder";
import type { ArtistRecord } from "@/types/Artist";
import { getSessionById } from "@/lib/sessions/getSessionById";

const ROSTER_RETRY_MS = 30_000;

interface UseArtistFromChatParams {
  sessionId?: string;
}

/**
 * Selects the artist linked to the open chat from its session's `artistId`
 * (`GET /api/sessions/{sessionId}`), so opening a chat switches the active
 * artist to that chat's artist. Replaces the legacy
 * `GET /api/chats/{chatId}/artist` call, which 404s on workflow chats.
 *
 * Every chat is reached via the canonical
 * `/sessions/{sessionId}/chats/{chatId}` route, so `sessionId` is always
 * available — no chatId-only fallback is needed (the legacy `/chat/:id`
 * route was removed in chat#1765).
 */
export function useArtistFromChat({ sessionId }: UseArtistFromChatParams) {
  const { getAccessToken } = usePrivy();
  const { userData } = useUserProvider();
  const userId = userData?.id;
  const { selectedArtist, artists, isError, setSelectedArtist, getArtists } =
    useArtistProvider();

  const { data: sessionData } = useQuery({
    queryKey: ["session", userId, sessionId],
    queryFn: async () => {
      const accessToken = await getAccessToken();
      if (!accessToken) {
        throw new Error("No access token");
      }
      return getSessionById(sessionId as string, accessToken);
    },
    enabled: !!sessionId && !!userId,
    staleTime: Infinity,
    retry: 1,
  });

  const artistAccountId = sessionData?.session.artistId ?? undefined;

  // A request can outlive the chat that started it, and `getArtists` selects
  // the artist it was called with. The timer cannot own this check: a refetch
  // clears `isError`, which would cancel the retry that caused it.
  const selectedArtistId = selectedArtist?.account_id;
  const contextRef = useRef<object | null>(null);
  useEffect(() => {
    contextRef.current = {};
    return () => {
      contextRef.current = null;
    };
  }, [sessionId, artistAccountId, selectedArtistId, getArtists]);

  const loadChatArtist = useCallback(() => {
    const context = contextRef.current;
    const isCurrent = () => contextRef.current === context;
    // A failure is already exposed as `isError`.
    getArtists(artistAccountId, isCurrent).catch(() => undefined);
  }, [artistAccountId, getArtists]);

  useEffect(() => {
    if (sessionData?.session.artistId === null && selectedArtist) {
      setSelectedArtist(null);
      return;
    }
    if (!artistAccountId || selectedArtist?.account_id === artistAccountId) {
      return;
    }

    const artistList = artists as ArtistRecord[];
    const artist = artistList.find(
      (entry) => entry.account_id === artistAccountId,
    );

    if (artist) {
      setSelectedArtist(artist);
      return;
    }

    loadChatArtist();
  }, [
    sessionData,
    artistAccountId,
    selectedArtist,
    artists,
    setSelectedArtist,
    loadChatArtist,
  ]);

  // Without the roster the chat has no artist context, and a tab that stays
  // focused gets no other refetch, so keep retrying slowly until it loads.
  const needsRoster =
    isError && !!artistAccountId && selectedArtistId !== artistAccountId;

  useEffect(() => {
    if (!needsRoster) return;
    const timer = setInterval(loadChatArtist, ROSTER_RETRY_MS);
    return () => clearInterval(timer);
  }, [needsRoster, loadChatArtist]);
}
