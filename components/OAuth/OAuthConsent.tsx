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
  // Keep signup intent across the Privy login, scoped to this connection request.
  const [signup, setSignup] = useState<string>();
  const clearSignup = useCallback(() => setSignup(undefined), []);
  const requestKey = JSON.stringify([issuer, interaction]);
  // Each authorization interaction and signed-in identity owns its pending decision.
  const sessionKey = JSON.stringify([
    issuer,
    interaction,
    auth.ready,
    auth.authenticated,
    auth.user?.id,
  ]);
  return (
    <OAuthConsentSession
      key={sessionKey}
      issuer={issuer}
      interaction={interaction}
      auth={auth}
      creatingAccount={signup === requestKey}
      startLogin={(createAccount) => {
        setSignup(createAccount ? requestKey : undefined);
        auth.login();
      }}
      clearSignup={clearSignup}
    />
  );
}
