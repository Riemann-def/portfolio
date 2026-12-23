import { createHash, scryptSync } from "crypto";

/* This repository is public, so the password is not in it. A correct password
   derives a key, the visitor's cookie keeps that key, and only a digest of the
   key is stored here: enough to check it, useless to obtain it. */

const SALT = "e419a25fcdfeb37491dd107e";
const DIGEST = "34e5f21f76089379fb5699b477f8e645b59d712bd474268346a9b07c1634f554";

export const KEY_COOKIE = "escucha";

/** Midnight on the 24th, Spanish time. Nothing opens before, password or not. */
export const BIRTHDAY = "2026-12-24T00:00:00+01:00";

/** With a minute to spare, in case a phone's clock runs slightly fast. */
export const isTime = () => Date.now() >= Date.parse(BIRTHDAY) - 60_000;

/** Phones like to capitalise and add spaces, so neither counts. */
export function keyFrom(password: string) {
  const clean = password.normalize("NFKC").trim().toLowerCase().slice(0, 200);
  return scryptSync(clean, SALT, 32).toString("hex");
}

export function opens(key: string | undefined) {
  return !!key && createHash("sha256").update(key).digest("hex") === DIGEST;
}
