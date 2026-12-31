"use client";
import { useEffect, useState } from "react";
import { getReleaseStreamHistory } from "@/lib/releases/getReleaseStreamHistory";
import { getRunSongs } from "@/lib/releases/getRunSongs";
import { getStreamPollDelay } from "@/lib/releases/getStreamPollDelay";
import { getStreamPeriod } from "@/lib/releases/getStreamPeriod";
import { STREAM_PAGE_SIZE } from "@/lib/releases/getReleaseStreamPage";
import { refreshStreamRecordings } from "@/lib/releases/refreshStreamRecordings";
import { requestStreamData } from "@/lib/releases/requestStreamData";
import {
  streamTrackingSchema,
  type StreamHistory,
  type StreamTracking,
} from "@/lib/releases/streamTypes";
const RETRY_MS = 20000;
/**
 * Saved history only; bounded polling never starts provider collection.
 * Each check reads the small run status, then only the history pages holding
 * songs collected since the last check. Everything is read again when another
 * run replaces it, when the run settles and at the last check.
 */
export function useCatalogStreamRead(
  catalogId: string,
  days: number,
  reload: number,
  getAccessToken: () => Promise<string | null>,
  since: string | null = null,
) {
  const [read, setRead] = useState<{
    key: string;
    history: StreamHistory | null;
    tracking: StreamTracking | null;
    error: string;
    loading: boolean;
  }>({ key: "", history: null, tracking: null, error: "", loading: false });
  const key = JSON.stringify([catalogId, days, since, reload]);
  const visible =
    read.key === key
      ? read
      : { history: null, tracking: null, error: "", loading: !!catalogId };
  useEffect(() => {
    if (!catalogId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let checks = 0;
    let startedAt = Date.now();
    let pausedAt: number | null = null;
    let firstLoadMs = 0;
    let failures = 0;
    let collecting = false;
    let songsArriving = false;
    let history: StreamHistory | null = null;
    let historySince = "";
    // Collected songs already in history. Null when the API does not list them.
    let loadedSongs: Set<string> | null = new Set();
    // The run those songs belong to. Another run lists the same songs again.
    let loadedRun: string | undefined;
    const load = async () => {
      if (controller.signal.aborted) return;
      if (checks > 0 && document.hidden) {
        pausedAt = Date.now();
        return;
      }
      checks++;
      let delay = getStreamPollDelay(
        checks,
        Date.now() - startedAt,
        firstLoadMs,
      );
      // Without the list every check reads everything, so make only 30.
      if (!loadedSongs && checks >= 30) delay = null;
      const period = getStreamPeriod(days, new Date(), since);
      const readHistory = () =>
        getReleaseStreamHistory(
          catalogId,
          period,
          getAccessToken,
          controller.signal,
        );
      const readTracking = async () => {
        const result = streamTrackingSchema.parse(
          await requestStreamData(
            `catalogs/${encodeURIComponent(catalogId)}/stream-tracking`,
            getAccessToken,
            controller.signal,
          ),
        );
        if (result.catalog_id !== catalogId)
          throw new Error("Unexpected catalog response");
        return result;
      };
      try {
        // One page of songs still arriving costs no more to read alongside.
        // The last check reads after the status, as nothing would catch a miss.
        const together =
          !history ||
          (delay !== null &&
            songsArriving &&
            history.recordings.length <= STREAM_PAGE_SIZE);
        const [readNow, tracking] = await Promise.all([
          !history || together ? readHistory() : history,
          readTracking(),
        ]);
        let nextHistory = readNow;
        const findRow = (isrc: string) =>
          nextHistory.recordings.find((row) => row.isrc === isrc);
        if (!history) firstLoadMs = Date.now() - startedAt;
        const run = tracking.latest_run;
        const running = ["queued", "running"].includes(run?.status ?? "");
        const songs = run?.id ? getRunSongs(run.coverage) : null;
        const nextSongs = songs && new Set(songs);
        let nextRun = run?.id;
        let missedSongs = false;
        const arrived = songs?.filter((isrc) => !loadedSongs?.has(isrc)) ?? [];
        if (!history || together) {
          // Both were read at once, so history can miss the newest songs. One
          // already read after a status is settled, even if it has no row.
          for (const isrc of songs ?? []) {
            if (run?.id === loadedRun && loadedSongs?.has(isrc)) continue;
            const row = findRow(isrc);
            if (row && row.latest_attempt !== null) continue;
            nextSongs?.delete(isrc);
            missedSongs = true;
          }
          // One run can also replace another between the two reads.
          const historyRun = nextHistory.latest_run;
          if (
            run?.id &&
            historyRun !== undefined &&
            historyRun?.id !== run.id
          ) {
            nextRun = historyRun?.id;
            missedSongs = true;
          }
        } else if (
          songs &&
          loadedSongs &&
          run?.id === loadedRun &&
          running &&
          delay !== null &&
          period.since === historySince
        ) {
          // Read after the status, so history never misses a listed song.
          if (arrived.length)
            nextHistory =
              (await refreshStreamRecordings(
                history,
                arrived,
                getAccessToken,
                controller.signal,
              )) ?? (await readHistory());
        } else nextHistory = await readHistory();
        if (controller.signal.aborted) return;
        history = nextHistory;
        historySince = period.since;
        loadedSongs = nextSongs;
        loadedRun = nextRun;
        // A song with no row yet needs a read after the status, not beside it.
        songsArriving = running && arrived.some(findRow);
        failures = 0;
        setRead({ key, history, tracking, error: "", loading: false });
        collecting = running || missedSongs;
        if (collecting && delay !== null)
          timer = setTimeout(load, running ? delay : 0);
      } catch (error) {
        if (controller.signal.aborted) return;
        const retryable =
          collecting &&
          error instanceof Error &&
          error.message === "Could not load streams. Please retry.";
        setRead((previous) => ({
          key,
          history: retryable && previous.key === key ? previous.history : null,
          tracking:
            retryable && previous.key === key ? previous.tracking : null,
          error:
            error instanceof Error && error.name !== "ZodError"
              ? error.message
              : "Could not load streams. Please retry.",
          loading: false,
        }));
        failures++;
        // An outage gets 30 checks, or 10 tries if it starts after those.
        if (retryable && delay !== null && (checks < 30 || failures < 10))
          timer = setTimeout(load, Math.max(RETRY_MS, delay));
      }
    };
    const resume = () => {
      if (pausedAt === null || document.hidden) return;
      startedAt += Date.now() - pausedAt;
      pausedAt = null;
      void load();
    };
    document.addEventListener("visibilitychange", resume);
    void load();
    return () => {
      document.removeEventListener("visibilitychange", resume);
      controller.abort();
      clearTimeout(timer);
    };
  }, [catalogId, days, since, key, getAccessToken]);
  return visible;
}
