import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { usePrivy } from "@privy-io/react-auth";
import { Check, ChevronDown } from "lucide-react";
import styles from "./OAuthEntrance.module.css";
import Logo from "@/components/Logo/Logo";
import { ensureAccount } from "@/lib/accounts/ensureAccount";
import { Button } from "@/components/ui/button";
import {
  createConsentClient,
  type ConsentMetadata,
} from "@/lib/oauth/createConsentClient";

const consentActionClass =
  "h-10 rounded-full bg-[#0565bb] text-white shadow-none hover:bg-[#04559e] focus-visible:ring-2 focus-visible:ring-offset-2";

export default function OAuthConsentSession({
  issuer,
  interaction,
  auth,
  creatingAccount,
  startLogin,
  clearSignup,
}: {
  issuer: string;
  interaction: string;
  auth: ReturnType<typeof usePrivy>;
  creatingAccount: boolean;
  startLogin: (createAccount: boolean) => void;
  clearSignup: () => void;
}) {
  const { ready, user, logout, getAccessToken } = auth;
  const authenticated = ready && auth.authenticated;
  const client = useMemo(
    () => createConsentClient(issuer, interaction),
    [issuer, interaction],
  );
  const [destination, setDestination] = useState("this app");
  useEffect(() => {
    if (!ready || authenticated) return;
    const abort = new AbortController();
    void client
      .destination(abort.signal)
      .then((label) => {
        if (!abort.signal.aborted) setDestination(label);
      })
      .catch(() => {
        // An unavailable label must never block sign-in.
      });
    return () => abort.abort();
  }, [ready, authenticated, client]);
  const [loaded, setLoaded] = useState<{
    userId: string;
    issuer: string;
    interaction: string;
    metadata: ConsentMetadata;
  }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const userId = user?.id;
  const email = user?.email?.address;
  const [retry, setRetry] = useState(0);
  const metadata =
    loaded?.userId === userId &&
    loaded?.issuer === issuer &&
    loaded?.interaction === interaction
      ? loaded.metadata
      : undefined;

  useEffect(() => {
    if (!ready || !authenticated || !userId) return;
    const abort = new AbortController();
    void (async () => {
      try {
        setError("");
        const token = await getAccessToken();
        if (!token) throw new Error("Sign in again to connect your account.");
        if (abort.signal.aborted) return;
        if (creatingAccount) {
          if (!email)
            throw new Error("Verify your email to create a Recoup account.");
          try {
            const account = await ensureAccount({
              email,
              accessToken: token,
              apiOrigin: new URL(issuer).origin,
            });
            if (!account?.account_id) throw new Error();
          } catch {
            throw new Error(
              "We couldn’t finish creating your account. Please try again.",
            );
          }
          if (!abort.signal.aborted) clearSignup();
          return;
        }
        const result = await client.load(token, abort.signal);
        if (!abort.signal.aborted)
          setLoaded({ userId, issuer, interaction, metadata: result });
      } catch (cause) {
        if (!abort.signal.aborted)
          setError(
            cause instanceof Error
              ? cause.message
              : "Unable to load connection request.",
          );
      }
    })();
    return () => abort.abort();
  }, [
    ready,
    creatingAccount,
    clearSignup,
    email,
    retry,
    authenticated,
    userId,
    getAccessToken,
    client,
    issuer,
    interaction,
  ]);

  const decide = async (decision: "approve" | "deny") => {
    if (!metadata || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const token = await getAccessToken();
      if (!token) throw new Error("Sign in again to connect your account.");
      // Neither submission nor navigation may outlive the consent session.
      if (!active.current) return;
      const redirectUrl = await client.decide(token, metadata.csrf, decision);
      if (active.current) window.location.assign(redirectUrl);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to finish connection.",
      );
      // Approval is one-use; a failed response requires a new connection request.
      setLoaded(undefined);
      setBusy(false);
      submitting.current = false;
    }
  };

  return (
    <section
      aria-labelledby="consent-title"
      className={`mx-auto w-full px-6 py-10 ${authenticated ? "max-w-md" : "max-w-[344px]"}`}
    >
      <div
        aria-hidden="true"
        className={`absolute inset-x-0 top-0 -z-10 bg-[url('/brand/hero-sky.webp')] bg-cover bg-center mask-b-from-0% mask-b-to-100% dark:opacity-40 ${authenticated ? "h-24" : "h-[42dvh] max-h-96"}`}
      />
      <header className="text-center">
        <Logo isExpanded className={`justify-center ${styles.logo}`} />
        <h1
          id="consent-title"
          className={
            metadata
              ? "mt-5 break-words text-xl font-medium tracking-tight"
              : "sr-only"
          }
        >
          {metadata ? (
            <>
              Connect <span>{metadata.clientName}</span> to Recoup
            </>
          ) : (
            "Connect to Recoup"
          )}
        </h1>
        {authenticated && (
          <div className="mt-3 flex flex-wrap items-center justify-center gap-x-2 text-sm text-muted-foreground">
            <span className="break-all">
              {user?.email?.address ?? "Signed in to Recoup"}
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setLoaded(undefined);
                setError("");
                await logout();
                clearSignup();
              }}
              className="min-h-11 shrink-0 rounded-md px-1 text-brand-link hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              Switch
            </button>
          </div>
        )}
      </header>
      <div className="mt-3 space-y-4">
        {!authenticated ? (
          <div className="relative text-center">
            {!ready && (
              <div
                role="status"
                className={`absolute inset-0 flex flex-col items-center ${styles.loading}`}
              >
                <span className="sr-only">Loading sign-in…</span>
                <span className="my-1 h-3 w-4/5 rounded-full bg-muted" />
                <span className="mt-auto h-9 w-36 max-w-full rounded-full bg-brand-link/10" />
                <span className="mt-5 mb-1 h-3 w-24 rounded-full bg-muted" />
              </div>
            )}
            {/* Reserve the final layout while the sign-in provider initializes. */}
            <div
              className={`space-y-4 ${ready ? styles.actions : "invisible"}`}
              aria-hidden={!ready}
            >
              <p className="mx-auto mb-5 text-pretty text-center text-sm leading-5 text-muted-foreground">
                Connect your Recoup account to {destination}.
              </p>
              <Button
                disabled={!ready}
                onClick={() => startLogin(false)}
                className={`${consentActionClass} mx-auto flex h-9 w-36 max-w-full`}
              >
                Sign in
              </Button>
              <p className="text-center text-[13px] text-muted-foreground">
                <button
                  type="button"
                  className="cursor-pointer rounded-sm font-medium text-brand-link hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
                  disabled={!ready}
                  onClick={() => startLogin(true)}
                >
                  Create account
                </button>
              </p>
            </div>
          </div>
        ) : (
          <>
            {metadata ? (
              <>
                <div className="space-y-3">
                  <h2 className="sr-only">Requested permissions</h2>
                  <ul className="space-y-3 text-sm">
                    {metadata.permissions.map((permission) => (
                      <li
                        key={permission.scope}
                        className="flex items-start gap-3 leading-5"
                      >
                        <Check
                          className="mt-1 size-4 shrink-0 text-foreground"
                          aria-hidden="true"
                        />
                        <span>
                          {permission.scope === "mcp:read"
                            ? "View artists, social profiles, and chat list"
                            : permission.scope === "mcp:write"
                              ? "Create and edit artist profiles"
                              : permission.description}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-3 text-xs leading-5 text-muted-foreground">
                  <p>
                    {metadata.permissions.some(
                      (permission) => permission.scope === "mcp:tools",
                    )
                      ? "Accessible workspaces"
                      : "Personal account"}{" "}
                    ·{" "}
                    {metadata.accessDurationDays === null
                      ? "Until you disconnect"
                      : `${metadata.accessDurationDays} days · Revoke anytime`}
                  </p>
                  <p>
                    {metadata.permissions.some(
                      (permission) => permission.scope === "mcp:tools",
                    )
                      ? "Includes personal and organization workspaces your account can access. Private conversations and tasks stay account-bound."
                      : "Your organization workspaces are not included."}{" "}
                  </p>
                  <details className="group">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                      <span>Unverified app</span>
                      <ChevronDown
                        className="size-3 shrink-0 motion-safe:transition-transform group-open:rotate-180"
                        aria-hidden="true"
                      />
                    </summary>
                    <div className="space-y-2 rounded-lg bg-secondary p-3">
                      <p>
                        The app name is supplied by its developer, not verified
                        by Recoup. Only continue if you recognize this app and
                        started this connection.
                      </p>
                      <p>
                        Access continues when you leave this page. Revoke access
                        in Connected agents.
                      </p>
                      <p className="break-all">
                        Client ID: {metadata.clientId}
                      </p>
                    </div>
                  </details>
                </div>
                <div className="flex flex-wrap gap-3">
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void decide("deny")}
                    className="h-11 min-w-20 flex-1"
                  >
                    Cancel
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => void decide("approve")}
                    className={`min-w-32 flex-[2] ${consentActionClass}`}
                  >
                    {busy ? "Connecting…" : "Allow access"}
                  </Button>
                </div>
              </>
            ) : (
              !error && (
                <p
                  role="status"
                  className="text-center text-sm text-muted-foreground"
                >
                  {creatingAccount
                    ? "Setting up your account and loading permissions…"
                    : "Loading requested permissions…"}
                </p>
              )
            )}
          </>
        )}
        {error && creatingAccount && authenticated && (
          <Button
            variant="outline"
            onClick={() => setRetry((count) => count + 1)}
          >
            Try again
          </Button>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
