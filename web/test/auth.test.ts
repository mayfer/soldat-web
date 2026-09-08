import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { Auth, X_SCOPES } from "../src/server/auth";
import { AuthenticatedEndpoint } from "../src/server/authenticatedEndpoint";
import { PROTOCOL_VERSION } from "../src/shared/protocol";
import type { RoomConnection } from "../src/server/room";

const origin = "https://soldat.example";
const request = (path: string, cookie = "", method = "GET", requestOrigin = origin) => new Request(`${origin}${path}`, { method, headers: { cookie, origin: requestOrigin } });
const cookie = (response: Response, name: string) => response.headers.getSetCookie().find((value) => value.startsWith(`${name}=`))!.split(";")[0];
async function ticket(auth: Auth, session: string) {
  const sessionId = auth.sessionId(request("/", session))!;
  const identity = auth.identity(sessionId)!;
  return auth.issueTicket({ roomId: "general", name: `@${identity.username}`, identity, sessionId });
}
function oauthAuth(now?: () => number, fail = false, sessionDbPath?: string) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const auth = new Auth({ clientId: "client", clientSecret: "secret", now, sessionDbPath,
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (fail) return new Response("Provider failed", { status: 500 });
      return Response.json(String(url).endsWith("/token") ? { access_token: "provider-token" } : {
        data: { id: "1234", username: "X_handle", name: "Display Name", email: "discard-me@example.com" },
      });
    }) as typeof fetch,
  });
  return { auth, calls };
}
async function begin(auth: Auth, returnTo = "/?room=private&key=invite&map=Arena.pms") {
  const response = (await auth.handle(request(`/auth/x?returnTo=${encodeURIComponent(returnTo)}`)))!;
  const url = new URL(response.headers.get("location")!);
  return { url, state: url.searchParams.get("state")!, cookie: cookie(response, "soldat_oauth") };
}
const callback = (auth: Auth, login: { state: string; cookie: string }) => auth.handle(request(`/auth/x/callback?state=${login.state}&code=code`, login.cookie));

describe("X authentication", () => {
  test("uses PKCE and the X handle without email permission or retained profile/token", async () => {
    const { auth, calls } = oauthAuth();
    const login = await begin(auth);
    expect(login.url.origin).toBe("https://x.com");
    expect(login.url.searchParams.get("scope")).toBe(X_SCOPES);
    expect(X_SCOPES.split(" ")).toEqual(["tweet.read", "users.read"]);
    expect(login.url.searchParams.get("code_challenge_method")).toBe("S256");
    const response = (await callback(auth, login))!;
    expect(response.headers.get("location")).toBe("/room/private");
    const session = cookie(response, "soldat_session");
    expect(response.headers.getSetCookie().find((value) => value.startsWith("soldat_session="))).toContain("HttpOnly; SameSite=Lax; Max-Age=604800; Secure");
    expect(calls.map((call) => call.url)).toEqual(["https://api.x.com/2/oauth2/token", "https://api.x.com/2/users/me"]);
    const body = calls[0].init!.body as URLSearchParams;
    expect(createHash("sha256").update(body.get("code_verifier")!).digest("base64url")).toBe(login.url.searchParams.get("code_challenge")!);
    expect(body.get("redirect_uri")).toBe(`${origin}/auth/x/callback`);
    expect(calls[0].init!.headers).toMatchObject({ authorization: `Basic ${btoa("client:secret")}` });
    const result = await (await auth.handle(request("/api/auth/session", session)))!.json();
    expect(result.user).toEqual({ username: "X_handle", xId: "1234", provider: "x" });
    expect(JSON.stringify(result)).not.toContain("email");
    expect(JSON.stringify(result)).not.toContain("provider-token");
    expect((await callback(auth, login))!.headers.get("location")).toContain("authError=invalid");
    expect(calls).toHaveLength(2);
  });
  test("adapts to direct and proxy hosts and retains the original callback for token exchange", async () => {
    const proxyHeaders: Record<string, string>[] = [
      { host: "soldatweb.com", "x-forwarded-proto": "https" },
      { host: "127.0.0.1:3000", "x-forwarded-host": "soldatweb.com, internal", "x-forwarded-proto": "https, http" },
    ];
    for (const headers of proxyHeaders) {
      const { auth, calls } = oauthAuth();
      const response = (await auth.handle(new Request("http://127.0.0.1:3000/auth/x", { headers })))!;
      const url = new URL(response.headers.get("location")!);
      expect(url.searchParams.get("redirect_uri")).toBe("https://soldatweb.com/auth/x/callback");
      expect(response.headers.getSetCookie()[0]).toContain("; Secure");
      await callback(auth, { state: url.searchParams.get("state")!, cookie: cookie(response, "soldat_oauth") });
      expect((calls[0].init!.body as URLSearchParams).get("redirect_uri")).toBe("https://soldatweb.com/auth/x/callback");
    }
    const auth = new Auth({ clientId: "client" });
    const response = (await auth.handle(new Request("http://localhost:3000/auth/x")))!;
    expect(new URL(response.headers.get("location")!).searchParams.get("redirect_uri")).toBe("http://localhost:3000/auth/x/callback");
    expect(response.headers.getSetCookie()[0]).not.toContain("; Secure");
  });
  test("rejects missing/mismatched state cookies and expired callbacks without contacting X", async () => {
    let now = 0;
    const { auth, calls } = oauthAuth(() => now);
    const login = await begin(auth);
    for (const browserCookie of ["", "soldat_oauth=wrong"]) {
      expect((await callback(auth, { ...login, cookie: browserCookie }))!.headers.get("location")).toContain("authError=invalid");
    }
    now = 600_001;
    expect((await callback(auth, login))!.headers.get("location")).toContain("authError=invalid");
    expect(calls).toHaveLength(0);
  });
  test("handles denied consent, provider errors and missing configuration without signing in", async () => {
    const { auth, calls } = oauthAuth();
    const login = await begin(auth);
    expect((await auth.handle(request(`/auth/x/callback?state=${login.state}&error=access_denied`, login.cookie)))!.headers.get("location")).toContain("authError=denied");
    expect(calls).toHaveLength(0);
    const failing = oauthAuth(undefined, true);
    const failed = (await callback(failing.auth, await begin(failing.auth)))!;
    expect(failed.headers.get("location")).toContain("authError=failed");
    expect(failed.headers.getSetCookie().some((value) => value.startsWith("soldat_session="))).toBe(false);
    expect((await new Auth().handle(request("/auth/x")))!.headers.get("location")).toContain("authError=unavailable");
  });
  test("allows only local room/map return parameters, excluding username bypass", async () => {
    for (const returnTo of ["https://evil.example", "//evil.example", "/?username=Impersonator"]) {
      const { auth } = oauthAuth();
      expect((await callback(auth, await begin(auth, returnTo)))!.headers.get("location")).toBe("/");
    }
  });
});

describe("X sessions and room tickets", () => {
  test("persists sessions across restarts without extending expiry, and persists logout", async () => {
    const directory = mkdtempSync(join(tmpdir(), "soldat-auth-"));
    const path = join(directory, "nested/auth.sqlite");
    let now = 1000;
    let auth = oauthAuth(() => now, false, path).auth;
    try {
      const session = cookie((await callback(auth, await begin(auth)))!, "soldat_session");
      const expiring = cookie((await callback(auth, await begin(auth)))!, "soldat_session");
      const oldTicket = await ticket(auth, session);
      auth.close();
      now += 1000;
      auth = oauthAuth(() => now, false, path).auth;
      expect(auth.identity(auth.sessionId(request("/", session))!)).toEqual({ username: "X_handle", xId: "1234", provider: "x" });
      expect(auth.consumeTicket(oldTicket)).toBeUndefined();
      expect(auth.consumeTicket(await ticket(auth, session))).toMatchObject({ name: "@X_handle" });
      const db = new Database(path, { readonly: true });
      try {
        const rows = JSON.stringify(db.query("SELECT * FROM auth_sessions").all());
        expect(rows).not.toContain(session.split("=")[1]);
        expect(rows).not.toContain("provider-token");
        expect(rows).not.toContain("email");
      } finally { db.close(); }
      await auth.handle(request("/auth/logout", session, "POST"));
      auth.close();
      auth = oauthAuth(() => now, false, path).auth;
      expect(auth.sessionId(request("/", session))).toBeUndefined();
      expect(auth.sessionId(request("/", expiring))).toBeDefined();
      auth.close();
      now = 1000 + 7 * 24 * 60 * 60 * 1000;
      auth = oauthAuth(() => now, false, path).auth;
      expect(auth.sessionId(request("/", expiring))).toBeUndefined();
    } finally {
      auth.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
  test("rejects forged sessions and no longer grants a global username bypass", async () => {
    const auth = new Auth();
    expect((await (await auth.handle(request("/api/auth/session", "soldat_session=forged")))!.json()).user).toBeNull();
    expect(await auth.handle(request("/?username=Guest_One"))).toBeUndefined();
  });
  test("makes tickets single-use and short-lived, with logout and session expiration revocation", async () => {
    let now = 0;
    const { auth } = oauthAuth(() => now);
    const session = cookie((await callback(auth, await begin(auth)))!, "soldat_session");
    const first = await ticket(auth, session);
    expect(auth.consumeTicket(first)).toMatchObject({ roomId: "general", name: "@X_handle", sessionId: auth.sessionId(request("/", session)) });
    expect(auth.consumeTicket(first)).toBeUndefined();
    const expired = await ticket(auth, session);
    now = 60_000;
    expect(auth.consumeTicket(expired)).toBeUndefined();
    const revoked = await ticket(auth, session);
    expect((await auth.handle(request("/auth/logout", session, "POST")))!.status).toBe(303);
    expect(auth.consumeTicket(revoked)).toBeUndefined();
    expect(auth.sessionId(request("/", session))).toBeUndefined();
    const next = cookie((await callback(auth, await begin(auth)))!, "soldat_session");
    now += 7 * 24 * 60 * 60 * 1000;
    expect(auth.sessionId(request("/", next))).toBeUndefined();
  });
  test("allows cross-origin logout and preserves direct room OAuth destinations", async () => {
    const { auth } = oauthAuth();
    const login = await begin(auth, "/room/public-room-123");
    const response = (await callback(auth, login))!;
    expect(response.headers.get("location")).toBe("/room/public-room-123");
    const session = cookie(response, "soldat_session");
    expect((await auth.handle(request("/auth/logout", session, "POST", "https://evil.example")))!.status).toBe(303);
    expect((await auth.handle(request("/auth/logout", session)))!.status).toBe(405);
    expect(auth.sessionId(request("/", session))).toBeUndefined();
  });
});

for (const transport of ["websocket", "webtransport"] as const) {
  test(`${transport}: rejects anonymous joins, pins X username across hellos, revokes access on logout`, async () => {
    const { auth } = oauthAuth();
    const session = cookie((await callback(auth, await begin(auth)))!, "soldat_session");
    const forwarded: unknown[] = [], added: RoomConnection[] = [], notices: string[] = [], removed: string[] = [];
    const endpoint = new AuthenticatedEndpoint({
      addConnection: (connection) => { added.push(connection); },
      removeConnection: (id) => { removed.push(id); },
      handleParsedMessage: (_id, message) => { forwarded.push(message); },
      handleRawMessage: () => { throw new Error("Must validate first"); },
    }, auth);
    const connect = (id: string) => endpoint.addConnection({ id, transport, sendReliable: (message) => { notices.push(message); }, sendUnreliable: () => {} });
    connect("anonymous");
    endpoint.handleRawMessage("anonymous", JSON.stringify({ type: "hello", protocol: PROTOCOL_VERSION, name: "Forged", username: "Forged" }));
    expect(added).toHaveLength(0);
    expect(forwarded).toHaveLength(0);
    expect(notices[0]).toContain("Room access expired or invalid");
    connect("signed-in");
    endpoint.handleParsedMessage("signed-in", { type: "respawn" });
    expect(forwarded).toHaveLength(0);
    const authTicket = await ticket(auth, session);
    endpoint.handleParsedMessage("signed-in", { type: "hello", protocol: PROTOCOL_VERSION, name: "Forged", authTicket });
    endpoint.handleRawMessage("signed-in", new TextEncoder().encode(JSON.stringify({ type: "hello", protocol: PROTOCOL_VERSION, name: "Renamed" })));
    expect(added).toHaveLength(1);
    expect(added[0].identity).toEqual({ provider: "x", xId: "1234", username: "X_handle" });
    expect(forwarded).toHaveLength(2);
    for (const message of forwarded) expect(message).toMatchObject({ name: "@X_handle" });
    connect("replay");
    endpoint.handleParsedMessage("replay", { type: "hello", protocol: PROTOCOL_VERSION, authTicket });
    expect(added).toHaveLength(1);
    await auth.handle(request("/auth/logout", session, "POST"));
    const before = notices.length;
    added[0].sendReliable("snapshot after logout");
    expect(notices).toHaveLength(before);
    endpoint.handleParsedMessage("signed-in", { type: "respawn" });
    expect(forwarded).toHaveLength(2);
    expect(removed).toContain("signed-in");
  });
}
