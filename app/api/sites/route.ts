import { proxySitesRequest } from "@/lib/sites/proxySitesRequest";
export const maxDuration = 300;
/** Forward listing to the canonical Sites API. */
export async function GET(request: Request) {
  const { search, searchParams } = new URL(request.url);
  const response = await proxySitesRequest(request, search);
  const views = searchParams.getAll("view");
  const askedForSummary = views.length === 1 && views[0] === "summary";
  if (response.status !== 400 || !askedForSummary) return response;
  // An API without the short list rejects `view`; the page can show full sites too.
  // Not awaited: a slow or failed cancel must not hold up the fallback.
  response.body?.cancel().catch(() => undefined);
  searchParams.delete("view");
  return proxySitesRequest(request, `?${searchParams}`);
}
/** Forward draft creation to the canonical Sites API. */
export async function POST(request: Request) {
  return proxySitesRequest(request, "");
}
