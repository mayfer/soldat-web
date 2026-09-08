import { createHash, randomBytes } from "node:crypto";
import { SessionStore } from "./sessionStore";

// Deliberately excludes users.email and offline.access. Tokens are used only
// to look up the username, then discarded; no email field is requested/stored.
export const X_SCOPES = "tweet.read users.read";
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const LOGIN_SECONDS = 10 * 60;
const randomToken = () => randomBytes(32).toString("base64url");
export type Identity = { username: string; provider: "x" | "bypass"; xId?: string };
type Login = { verifier: string; returnTo: string; redirectUri: string; expiresAt: number };
export type RoomAdmission = { roomId: string; name: string; sessionId?: string; identity?: Identity };
type Ticket = { admission: RoomAdmission; expiresAt: number };
export type AuthOptions = {
  sessionDbPath?: string;
  clientId?: string;
  clientSecret?: string;
  fetch?: typeof fetch;
  now?: () => number;
};

export class Auth {
  private sessions: SessionStore;
  private nextSessionPrune = 0;
  private logins = new Map<string, Login>();
  private tickets = new Map<string, Ticket>();
  private now: () => number;
  private fetch: typeof fetch;

  constructor(private options: AuthOptions = {}) {
    this.now = options.now ?? Date.now;
    this.fetch = options.fetch ?? fetch;
    this.sessions = new SessionStore(options.sessionDbPath);
    this.prune();
  }

  close(): void { this.sessions.close(); }

  get configured(): boolean { return Boolean(this.options.clientId); }

  sessionId(request: Request): string | undefined {
    const id = this.cookie(request, "soldat_session");
    return id && this.identity(id) ? id : undefined;
  }

  identity(id: string): Identity | undefined {
    const session = this.sessions.get(id);
    if (!session || session.expiresAt <= this.now()) {
      if (session) this.sessions.delete(id);
      return undefined;
    }
    return session.identity;
  }

  issueTicket(admission: RoomAdmission): string {
    this.prune();
    const ticket = randomToken();
    this.tickets.set(ticket, { admission, expiresAt: this.now() + 60_000 });
    return ticket;
  }

  admissionValid(admission: RoomAdmission): boolean {
    return !admission.sessionId || this.identity(admission.sessionId)?.provider === "x";
  }

  consumeTicket(ticket: string): RoomAdmission | undefined {
    const entry = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    return entry && entry.expiresAt > this.now() && this.admissionValid(entry.admission) ? entry.admission : undefined;
  }

  async handle(request: Request): Promise<Response | undefined> {
    this.prune();
    const url = new URL(request.url);
    if (url.pathname === "/api/auth/session" && request.method === "GET") {
      const id = this.sessionId(request);
      return this.json({ user: id ? this.identity(id) : null, xConfigured: this.configured });
    }
    if (url.pathname === "/auth/logout") {
      if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
      const id = this.sessionId(request);
      if (id) this.sessions.delete(id);
      return this.redirect("/", [this.setCookie(request, "soldat_session", "", 0)]);
    }
    if (url.pathname === "/auth/x" && request.method === "GET") {
      if (!this.configured) return this.redirect(`${safeReturnTo(url.searchParams.get("returnTo"))}?authError=unavailable`);
      const state = randomToken();
      const verifier = randomToken();
      const redirectUri = `${requestOrigin(request)}/auth/x/callback`;
      this.logins.set(state, { verifier, redirectUri, returnTo: safeReturnTo(url.searchParams.get("returnTo")), expiresAt: this.now() + LOGIN_SECONDS * 1000 });
      const authorize = new URL("https://x.com/i/oauth2/authorize");
      authorize.search = new URLSearchParams({
        response_type: "code", client_id: this.options.clientId!,
        redirect_uri: redirectUri, scope: X_SCOPES, state,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
      }).toString();
      return this.redirect(authorize.href, [this.setCookie(request, "soldat_oauth", state, LOGIN_SECONDS)]);
    }
    if (url.pathname === "/auth/x/callback" && request.method === "GET") {
      const state = url.searchParams.get("state");
      const login = state ? this.logins.get(state) : undefined;
      const clear = this.setCookie(request, "soldat_oauth", "", 0);
      if (!this.configured || !state || !login || this.cookie(request, "soldat_oauth") !== state) {
        return this.redirect("/?authError=invalid", [clear]);
      }
      this.logins.delete(state); // Every callback is single-use, including denial/failure.
      if (url.searchParams.has("error")) return this.redirect(`${login.returnTo}?authError=denied`, [clear]);
      const code = url.searchParams.get("code");
      if (!code) return this.redirect("/?authError=invalid", [clear]);
      try {
        const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
        if (this.options.clientSecret) {
          headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(this.options.clientId!)}:${encodeURIComponent(this.options.clientSecret)}`).toString("base64")}`;
        }
        const tokenResponse = await this.fetch("https://api.x.com/2/oauth2/token", {
          method: "POST", headers, signal: AbortSignal.timeout(10_000),
          body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: this.options.clientId!, redirect_uri: login.redirectUri, code_verifier: login.verifier }),
        });
        if (!tokenResponse.ok) throw new Error("Token exchange failed");
        const token = await tokenResponse.json() as { access_token?: unknown };
        if (typeof token.access_token !== "string" || !token.access_token) throw new Error("Missing token");
        const profileResponse = await this.fetch("https://api.x.com/2/users/me", {
          headers: { authorization: `Bearer ${token.access_token}` }, signal: AbortSignal.timeout(10_000),
        });
        if (!profileResponse.ok) throw new Error("Profile lookup failed");
        const profile = await profileResponse.json() as { data?: { id?: unknown; username?: unknown } };
        const username = profile.data?.username;
        const xId = profile.data?.id;
        if (typeof username !== "string" || !/^[A-Za-z0-9_]{1,15}$/.test(username) || typeof xId !== "string" || !xId) throw new Error("Invalid X identity");
        return this.signIn(request, { username, provider: "x", xId }, login.returnTo, [clear]);
      } catch {
        // Never log OAuth responses, access tokens, or profile data.
        return this.redirect(`${login.returnTo}?authError=failed`, [clear]);
      }
    }
    return undefined;
  }

  private signIn(request: Request, identity: Identity, returnTo: string, cookies: string[] = []): Response {
    const previous = this.sessionId(request);
    if (previous) this.sessions.delete(previous);
    const id = randomToken();
    this.sessions.set(id, { identity, expiresAt: this.now() + SESSION_SECONDS * 1000 });
    return this.redirect(returnTo, [...cookies, this.setCookie(request, "soldat_session", id, SESSION_SECONDS)]);
  }

  private cookie(request: Request, name: string): string | undefined {
    return request.headers.get("cookie")?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
  }

  private setCookie(request: Request, name: string, value: string, maxAge: number): string {
    const secure = requestOrigin(request).startsWith("https:");
    return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
  }

  private redirect(location: string, cookies: string[] = []): Response {
    const headers = new Headers({ location, "cache-control": "no-store", "referrer-policy": "no-referrer" });
    for (const cookie of cookies) headers.append("set-cookie", cookie);
    return new Response(null, { status: 303, headers });
  }

  private json(value: unknown, status = 200): Response {
    return Response.json(value, { status, headers: { "cache-control": "no-store" } });
  }

  private prune(): void {
    const now = this.now();
    if (now >= this.nextSessionPrune) {
      this.sessions.prune(now);
      this.nextSessionPrune = now + 60_000;
    }
    for (const entries of [this.logins, this.tickets]) {
      for (const [key, value] of entries) if (value.expiresAt <= this.now()) entries.delete(key);
      // Bound memory even when unauthenticated callers repeatedly begin logins.
      while (entries.size > 10_000) entries.delete(entries.keys().next().value!);
    }
  }
}

// Trust the reverse proxy to supply the browser-facing host and protocol.
function requestOrigin(request: Request): string {
  const url = new URL(request.url);
  const first = (name: string) => request.headers.get(name)?.split(",")[0]?.trim();
  const host = first("x-forwarded-host") || request.headers.get("host") || url.host;
  const protocol = first("x-forwarded-proto") || url.protocol.slice(0, -1);
  return new URL(`${protocol}://${host}`).origin;
}

function safeReturnTo(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/";
  const url = new URL(value, "http://local");
  if (url.origin !== "http://local") return "/";
  if (/^\/room(?:\/[a-z0-9-]+)?\/?$/.test(url.pathname)) return url.pathname;
  if (url.pathname === "/") {
    const room = url.searchParams.get("room");
    if (room && /^[a-z0-9-]+$/.test(room)) return `/room/${room}`;
  }
  return "/";
}
