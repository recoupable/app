import { getReleaseStreamPage, STREAM_PAGE_SIZE } from "./getReleaseStreamPage";
import type { StreamHistory } from "./streamTypes";

/**
 * Read again only the pages that hold these songs, for the period already loaded.
 * Returns null when a song is not loaded yet or the catalog no longer lines up,
 * so a full read is needed.
 */
export async function refreshStreamRecordings(
  history: StreamHistory,
  isrcs: string[],
  getAccessToken: () => Promise<string | null>,
  signal: AbortSignal,
): Promise<StreamHistory | null> {
  const loaded = new Set(history.recordings.map(({ isrc }) => isrc));
  if (isrcs.some((isrc) => !loaded.has(isrc))) return null;
  const wanted = new Set(isrcs);
  const pages = [
    ...new Set(
      history.recordings.flatMap((recording, index) =>
        wanted.has(recording.isrc)
          ? [Math.floor(index / STREAM_PAGE_SIZE) + 1]
          : [],
      ),
    ),
  ];
  const period = {
    since: history.periods.current.start,
    days: history.periods.days,
  };
  const recordings = [...history.recordings];
  for (let offset = 0; offset < pages.length; offset += 3) {
    const results = await Promise.all(
      pages
        .slice(offset, offset + 3)
        .map((page) =>
          getReleaseStreamPage(
            history.catalog_id,
            period,
            page,
            getAccessToken,
            signal,
          ),
        ),
    );
    for (const result of results) {
      const start = (result.pagination.page - 1) * STREAM_PAGE_SIZE;
      const current = recordings.slice(start, start + STREAM_PAGE_SIZE);
      if (
        result.pagination.total_count !== history.pagination.total_count ||
        result.recordings.length !== current.length ||
        result.recordings.some((row, i) => row.isrc !== current[i].isrc)
      )
        return null;
      recordings.splice(start, current.length, ...result.recordings);
    }
  }
  return { ...history, recordings };
}
