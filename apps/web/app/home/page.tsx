import { redirect } from "next/navigation";
import { webConfig } from "../../../../packages/contracts/environment";

/** Public home is a separate origin. No user-supplied redirect destination. */
export default function Page() {
  const app = new URL(webConfig().BETTER_AUTH_URL);
  const local = app.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(app.hostname);
  redirect(local ? "http://127.0.0.1:3001/" : "https://renewrelay.getvout.com/");
}
