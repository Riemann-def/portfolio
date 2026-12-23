import { cookies } from "next/headers";
import Gate from "./components/Gate";
import WindowPlayer from "./components/WindowPlayer";
import { BIRTHDAY, KEY_COOKIE, isTime, opens } from "./lock";

export default function EscuchaPage() {
  const key = cookies().get(KEY_COOKIE)?.value;
  if (!isTime() || !opens(key)) return <Gate until={BIRTHDAY} />;
  return <WindowPlayer src="/saber-de-ti-auricular-roto-suave.mp3" />;
}
