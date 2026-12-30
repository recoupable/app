"use client";
import { useEffect, useState } from "react";
import { getReleaseStreamHistory } from "@/lib/releases/getReleaseStreamHistory";
import { getStreamPeriod } from "@/lib/releases/getStreamPeriod";
import { requestStreamData } from "@/lib/releases/requestStreamData";
import {
  streamTrackingSchema,
  type StreamHistory,
  type StreamTracking,
} from "@/lib/releases/streamTypes";
const MAX_POLLS = 30;
const POLL_MS = 10000;
const RETRY_MS = 20000;
const PROGRESS_RELOAD_MS = 60000;
/**
 * Saved history only; bounded polling never starts provider collection.
 * Polls read the small run status. The full history is read again when the run
 * settles, at the last poll, and at most once a minute while songs arrive.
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
    let attempts = 0;
    let collecting = false;
    let paused = false;
    let history: StreamHistory | null = null;
    let historyProgress = "";
    let historyReadAt = 0;
    const load = async () => {
      if (controller.signal.aborted) return;
      if (attempts > 0 && document.hidden) {
        paused = true;
        return;
      }
      const lastPoll = ++attempts === MAX_POLLS;
      const period = getStreamPeriod(days, new Date(), since);
      const readHistory = async () => {
        const startedAt = Date.now();
        const result = await getReleaseStreamHistory(
          catalogId,
          period,
          getAccessToken,
          controller.signal,
        );
        historyReadAt = startedAt;
        return result;
      };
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
        let tracking: StreamTracking;
        let nextHistory = history;
        if (nextHistory) tracking = await readTracking();
        else
          [nextHistory, tracking] = await Promise.all([
            readHistory(),
            readTracking(),
          ]);
        const run = tracking.latest_run;
        const running = ["queued", "running"].includes(run?.status ?? "");
        // The API adds a song to coverage in the same write as its streams.
        const progress = JSON.stringify([period.since, run?.coverage]);
        const progressDue =
          (run?.coverage === undefined || progress !== historyProgress) &&
          Date.now() - historyReadAt >= PROGRESS_RELOAD_MS;
        // Read after the status, so a settled run never leaves out its last songs.
        if (history && (!running || lastPoll || progressDue))
          nextHistory = await readHistory();
        if (controller.signal.aborted) return;
        if (nextHistory !== history) historyProgress = progress;
        history = nextHistory;
        setRead({ key, history, tracking, error: "", loading: false });
        collecting = running;
        if (collecting && !lastPoll) timer = setTimeout(load, POLL_MS);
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
        if (retryable && !lastPoll) timer = setTimeout(load, RETRY_MS);
      }
    };
    const resume = () => {
      if (!paused || document.hidden) return;
      paused = false;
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
