// Google sign-in for the YouTube channel: bun scripts/youtube-auth.ts
// Saves the refresh token to ~/.config/youtube-manager/token.json
// (needs client.json there); then run: bun scripts/secrets.ts save
import { chmod } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { homedir } from "node:os";

const dir = `${homedir()}/.config/youtube-manager`;
const { installed: client } = await Bun.file(`${dir}/client.json`).json();
const verifier = randomBytes(32).toString("base64url");
const state = randomBytes(16).toString("base64url");
const done = Promise.withResolvers<string>();

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(req) {
    const q = new URL(req.url).searchParams;
    if (q.get("state") !== state) return new Response("Not found", { status: 404 });
    const code = q.get("code");
    if (code) done.resolve(code);
    else done.reject(new Error(q.get("error") ?? "no code"));
    return new Response(code ? "Signed in. You can close this tab." : "Sign-in failed.");
  },
});
const redirect_uri = `http://127.0.0.1:${server.port}`;

const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
url.search = new URLSearchParams({
  client_id: client.client_id,
  redirect_uri,
  response_type: "code",
  scope: [
    "https://www.googleapis.com/auth/youtube.force-ssl",
    "https://www.googleapis.com/auth/yt-analytics.readonly",
  ].join(" "),
  access_type: "offline",
  prompt: "consent select_account",
  state,
  code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  code_challenge_method: "S256",
}).toString();
console.log(`Open this URL to sign in:\n${url}\n`);
Bun.spawn(["xdg-open", url.toString()], { stdout: "ignore", stderr: "ignore" });

const code = await done.promise;
const res = await fetch("https://oauth2.googleapis.com/token", {
  method: "POST",
  body: new URLSearchParams({
    client_id: client.client_id,
    client_secret: client.client_secret,
    code,
    code_verifier: verifier,
    grant_type: "authorization_code",
    redirect_uri,
  }),
});
const token = (await res.json()) as { access_token: string; refresh_token?: string; scope: string; error?: string };
if (!res.ok || !token.refresh_token) throw new Error(`Token exchange failed: ${token.error ?? res.status}`);
await Bun.write(`${dir}/token.json`, JSON.stringify(token));
await chmod(`${dir}/token.json`, 0o600);
console.log(`Granted: ${token.scope}`);

const me = await fetch(
  "https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true",
  { headers: { Authorization: `Bearer ${token.access_token}` } },
);
const body = (await me.json()) as {
  error?: { message: string };
  items?: { id: string; snippet: { title: string }; statistics: unknown }[];
};
if (!me.ok) console.log(`Channel read failed: ${body.error?.message}`);
else for (const c of body.items ?? []) console.log(c.snippet.title, c.id, c.statistics);
if (me.ok && !body.items?.length) console.log("This account has no channel.");
await server.stop();
