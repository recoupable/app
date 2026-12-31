"use client";
import { useCallback, useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import OAuthConsentSession from "./OAuthConsentSession";

export default function OAuthConsent({
  issuer,
  interaction,
}: {
  issuer: string;
  interaction: string;
}) {
  const auth = usePrivy();
  // Only initialize accounts after an explicit Connect on this request.
  const [pendingLogin, setPendingLogin] = useState<string>();
  const clearLogin = useCallback(() => setPendingLogin(undefined), []);
  const requestKey = JSON.stringify([issuer, interaction]);
  // Each authorization interaction and signed-in identity owns its pending decision.
  const sessionKey = JSON.stringify([
    issuer,
    interaction,
    auth.authenticated && auth.ready,
    auth.user?.id,
  ]);
  return (
    <OAuthConsentSession
      key={sessionKey}
      issuer={issuer}
      interaction={interaction}
      auth={auth}
      initializingAccount={pendingLogin === requestKey}
      startLogin={() => {
        setPendingLogin(requestKey);
        auth.login();
      }}
      clearLogin={clearLogin}
    />
  );
}
