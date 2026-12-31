import { getClientApiBaseUrl } from "@/lib/api/getClientApiBaseUrl";
import type { AccountWithDetails } from "@/lib/supabase/accounts/getAccountWithDetails";

interface FetchOrCreateAccountResponse {
  data: AccountWithDetails;
}

/**
 * Creates or retrieves the current account from the dedicated API.
 */
export async function fetchOrCreateAccount({
  apiOrigin,
  email,
  wallet,
  accessToken,
}: {
  apiOrigin?: string;
  email?: string;
  wallet?: string;
  accessToken?: string | null;
}): Promise<AccountWithDetails> {
  const response = await fetch(
    `${apiOrigin ?? getClientApiBaseUrl()}/api/accounts`,
    {
      method: "POST",
      ...(apiOrigin ? { redirect: "error" as const } : {}),
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify({
        email,
        wallet,
      }),
    },
  );

  if (!response.ok) {
    throw new Error(
      `Account API request failed with status: ${response.status}`,
    );
  }

  const data: FetchOrCreateAccountResponse = await response.json();
  return data.data;
}
