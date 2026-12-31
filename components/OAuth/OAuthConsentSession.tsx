import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { usePrivy } from "@privy-io/react-auth";
import OAuthPermissions from "./OAuthPermissions";
import styles from "./OAuthEntrance.module.css";
import { consentDestinations } from "@/lib/oauth/consentDestinations";
import Image from "next/image";
import { SiOpenai } from "@icons-pack/react-simple-icons";

import { ensureAccount } from "@/lib/accounts/ensureAccount";
import { Button } from "@/components/ui/button";
import {
  createConsentClient,
  type ConsentMetadata,
} from "@/lib/oauth/createConsentClient";

const consentActionClass =
  "h-10 rounded-xl bg-[#0869cc] text-white shadow-[inset_0_1px_0_#ffffff30,0_2px_5px_#04559e24] hover:bg-[#075bb0] focus-visible:ring-2 focus-visible:ring-offset-2";

export default function OAuthConsentSession({
  issuer,
  interaction,
  auth,
  initializingAccount,
  startLogin,
  clearLogin,
}: {
  issuer: string;
  interaction: string;
  auth: ReturnType<typeof usePrivy>;
  initializingAccount: boolean;
  startLogin: () => void;
  clearLogin: () => void;
}) {
  const { ready, user, logout, getAccessToken } = auth;
  const authenticated = ready && auth.authenticated;
  const client = useMemo(
    () => createConsentClient(issuer, interaction),
    [issuer, interaction],
  );
  const [destination, setDestination] =
    useState<Awaited<ReturnType<typeof client.destination>>>();
  const label = destination?.name ?? "this app";
  useEffect(() => {
    const abort = new AbortController();
    const fallback = setTimeout(() => setDestination(null), 600);
    void client
      .destination(abort.signal)
      .then((label) => {
        if (!abort.signal.aborted) setDestination(label);
      })
      .catch(() => {
        if (!abort.signal.aborted) setDestination(null);
      })
      .finally(() => clearTimeout(fallback));
    return () => {
      clearTimeout(fallback);
      abort.abort();
    };
  }, [client]);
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
        if (initializingAccount) {
          if (!email) throw new Error("Verify your email to continue.");
          try {
            const account = await ensureAccount({
              email,
              accessToken: token,
              apiOrigin: new URL(issuer).origin,
            });
            if (!account?.account_id) throw new Error();
          } catch {
            throw new Error("We couldn’t load your account. Please try again.");
          }
          if (!abort.signal.aborted) clearLogin();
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
    initializingAccount,
    clearLogin,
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
      className={`mx-auto w-full px-6 py-10 ${authenticated ? "max-w-md" : "max-w-sm"}`}
    >
      <div
        aria-hidden="true"
        className={`absolute inset-x-0 top-0 -z-10 overflow-hidden mask-b-from-0% mask-b-to-100% dark:opacity-40 ${authenticated ? "h-[24dvh] max-h-64" : "h-[44dvh] max-h-[480px]"}`}
      >
        <div
          className={`absolute inset-0 bg-[url('/brand/hero-sky.webp')] bg-cover bg-center ${styles.sky}`}
        />
      </div>
      <header className="text-center">
        <div
          className={`flex h-14 items-center justify-center gap-4 ${destination !== undefined ? "" : "invisible"}`}
          aria-hidden="true"
        >
          <div
            className={`${styles.tile} ${styles.recoup} ${destination ? styles.paired : ""}`}
          />
          {destination && (
            <>
              <div className={styles.dots}>
                <span />
                <span />
                <span />
              </div>
              <div className={`${styles.tile} ${styles.partner}`}>
                {destination.name === "ChatGPT" ? (
                  <SiOpenai size={34} />
                ) : (
                  <Image
                    unoptimized
                    alt=""
                    width={34}
                    height={34}
                    className="size-[34px]"
                    src={`/oauth-clients/${consentDestinations[destination.name]}.svg`}
                  />
                )}
              </div>
            </>
          )}
        </div>
        <h1
          id="consent-title"
          className={`mt-5 break-words text-balance text-[22px] leading-7 font-semibold tracking-tight ${destination !== undefined ? styles.title : ""}`}
        >
          {authenticated ? (
            metadata ? (
              <>
                Allow <span>{metadata.clientName}</span> to use Recoup?
              </>
            ) : (
              <span className="sr-only">Connect to Recoup</span>
            )
          ) : destination !== undefined ? (
            `Connect Recoup to ${label}`
          ) : (
            <>
              <span className="sr-only">Connect to Recoup</span>
              <span
                aria-hidden="true"
                className="mx-auto block h-7 max-w-60 rounded-lg bg-muted"
              />
            </>
          )}
        </h1>
        {destination?.local && (
          <p className="mt-2 text-sm text-muted-foreground">
            Unverified local app
          </p>
        )}
        {authenticated && (
          <div className="mt-0.5 flex flex-wrap items-center justify-center gap-x-2 text-[13px] text-muted-foreground">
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
                clearLogin();
              }}
              className="min-h-11 shrink-0 rounded-md px-1 text-brand-link hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              Switch
            </button>
          </div>
        )}
      </header>
      <div className={authenticated ? "mt-3 space-y-5" : "mt-6"}>
        {!authenticated ? (
          ready ? (
            <Button
              onClick={startLogin}
              className={`${styles.actions} ${consentActionClass} mx-auto flex w-40 max-w-full`}
            >
              Connect
            </Button>
          ) : (
            <div
              role="status"
              className={`${styles.loading} mx-auto h-10 w-40 max-w-full rounded-xl bg-brand-link/10`}
            >
              <span className="sr-only">Loading sign-in…</span>
            </div>
          )
        ) : (
          <>
            {metadata ? (
              <>
                <OAuthPermissions metadata={metadata} />
                <div className="flex flex-wrap gap-3">
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => void decide("deny")}
                    className="h-10 min-w-20 flex-1 shadow-none"
                  >
                    Cancel
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => void decide("approve")}
                    className={`min-w-32 flex-[1.6] ${consentActionClass}`}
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
                  {initializingAccount
                    ? "Loading your account…"
                    : "Loading requested permissions…"}
                </p>
              )
            )}
          </>
        )}
        {error && (
          <div className="flex flex-col items-center gap-4 text-center">
            <p role="alert" className="text-balance text-sm text-destructive">
              {error}
            </p>
            {initializingAccount && authenticated && (
              <Button
                variant="outline"
                onClick={() => setRetry((count) => count + 1)}
              >
                Try again
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
