import { requestStreamData } from "./requestStreamData";
import { streamHistorySchema } from "./streamTypes";

export const STREAM_PAGE_SIZE = 25;

/** Read one page of saved streams, rejecting another catalog, page or period. */
export async function getReleaseStreamPage(
  catalogId: string,
  period: { since: string; days: number },
  page: number,
  getAccessToken: () => Promise<string | null>,
  signal: AbortSignal,
) {
  const query = new URLSearchParams({
    since: period.since,
    days: String(period.days),
    page: String(page),
    limit: String(STREAM_PAGE_SIZE),
  });
  const result = streamHistorySchema.parse(
    await requestStreamData(
      `catalogs/${encodeURIComponent(catalogId)}/streams?${query}`,
      getAccessToken,
      signal,
    ),
  );
  if (
    result.catalog_id !== catalogId ||
    result.pagination.page !== page ||
    result.periods.current.start !== period.since ||
    result.periods.days !== period.days
  )
    throw new Error("Stream response did not match this catalog and period.");
  return result;
}
