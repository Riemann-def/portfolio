"use server";

import { cookies, headers } from "next/headers";
import { KEY_COOKIE, isTime, keyFrom, opens } from "./lock";

/** Returns how many attempts have failed; on success the page re-renders open. */
export async function unlock(failed: number, form: FormData) {
  const key = keyFrom(String(form.get("password") ?? ""));
  if (!isTime() || !opens(key)) return failed + 1;

  cookies().set(KEY_COOKIE, key, {
    path: "/escucha",
    httpOnly: true,
    sameSite: "lax",
    // Plain http is only ever the local network, while testing.
    secure: headers().get("x-forwarded-proto") === "https",
    maxAge: 60 * 60 * 24 * 90,
  });
  return 0;
}
