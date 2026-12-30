import { describe, expect, it } from "vitest";
import nextConfig from "@/next.config.mjs";
import * as route from "../route";

describe("/privacy", () => {
  it.each([
    "",
    "?utm_source=x",
    "?q=%26a%3Db",
    "?next=https://example.com/a&u=https%3A%2F%2Fexample.com",
  ])("redirects to the fixed legal URL for query %j", (query) => {
    const get: (request: Request) => Response = route.GET;
    const response = get(new Request(`https://app.test/privacy${query}`));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://recoupable.dev/privacy-policy",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("only handles GET, which Next also uses for HEAD", () => {
    // A 307 to any other method makes the client resend its body cross-origin.
    // A static handler risks replaying the cached GET response to them.
    expect(Object.keys(route).sort()).toEqual(["GET", "dynamic"]);
    expect(route.dynamic).toBe("force-dynamic");
  });

  it("has no config redirect, which would forward queries and bodies", async () => {
    const { redirects } = nextConfig as {
      redirects: () => { source: string }[] | Promise<{ source: string }[]>;
    };
    const sources = (await redirects()).map((rule) => rule.source);

    expect(sources).not.toContain("/privacy");
  });
});
