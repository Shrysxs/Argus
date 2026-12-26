import { connection } from "next/server";
import { getPageUser } from "@/lib/auth/session";
import { HeaderClient } from "./header-client";

/** Server component: resolves the session so the header never flashes a logged-out state. */
export async function SiteHeader() {
  // Outside the catch below, which would swallow the signal that opts out of prerendering.
  await connection();
  const user = await getPageUser().catch(() => null);
  return (
    <HeaderClient
      user={user ? { email: user.email, creditsUsd: Number(user.creditsUsd), isAdmin: Boolean(user.isAdmin) } : null}
    />
  );
}
