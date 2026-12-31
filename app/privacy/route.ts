// Dynamic so other methods get a 405 and never a cached copy of the redirect.
export const dynamic = "force-dynamic";

/** Send visitors to the legal site, without forwarding their query string. */
export function GET() {
  return new Response(null, {
    status: 307,
    headers: {
      Location: "https://recoupable.dev/privacy-policy",
      "Cache-Control": "no-store",
    },
  });
}
