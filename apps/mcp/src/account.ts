// NovaForge Cloud account bridge.
//
// The Remote MCP server authenticates callers against the CloudBase `login`
// function (the same account system used by the NovaForge app and Home
// Assistant integration). Passwords are never stored locally: the only account
// secret the MCP server ever sees is an email session token issued by
// `email-login` / `session-verify`.
import { createHash, timingSafeEqual } from "node:crypto";
import { Failure } from "./common.js";

export const CLOUD_DEFAULT_ENDPOINT =
  "https://very-squid-d5gwcdki10d56d962-1454056908.ap-shanghai.app.tcloudbase.com/login";
export const ACCOUNT_TOKEN_PREFIX = "nfacct";
export const ACCOUNT_CLIENT_ID = "novaforge-remote-mcp";
export const ACCOUNT_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const ACCOUNT_CACHE_TTL_MS = 60 * 1000;

export type CloudData = { [key: string]: unknown };

export interface CloudReply {
  ok: boolean;
  code?: string;
  message?: string;
  data?: CloudData;
}

export interface AccountSession {
  email: string;
  token: string;
  tokenTs: number;
}

export interface AccountIdentity {
  email: string;
  name: string;
  roles: string[];
  roleLabels: string[];
  homeName?: string;
  admin: boolean;
  isRoot: boolean;
  builtin: boolean;
  actorHash: string;
  tokenTs: number;
}

export type AuthMode = "static" | "account";

export interface AuthResult {
  authenticated: boolean;
  mode: AuthMode;
  reason?: string;
  identity?: AccountIdentity;
}

export interface AccountAuthOptions {
  token?: string;
  endpoint?: string;
  timeoutMs?: number;
  cacheTtlMs?: number;
  now?: () => number;
}

export interface AccountAuthDescription {
  scheme: "Bearer";
  account_endpoint: string;
  token_prefix: string;
  session_ttl_ms: number;
  static_token_enabled: boolean;
}

/** Resolve the CloudBase `login` endpoint; an explicit value wins over the env. */
export function cloudEndpoint(override?: string): string {
  const configured = (
    override ??
    process.env.NOVAFORGE_CLOUD_ENDPOINT ??
    ""
  ).trim();
  const value = configured || CLOUD_DEFAULT_ENDPOINT;
  try {
    const url = new URL(value);
    if (url.protocol === "http:" || url.protocol === "https:") return value;
  } catch {
    // fall through to the failure below
  }
  throw new Failure(
    "CLOUD_ENDPOINT_INVALID",
    false,
    false,
    "endpoint must be an http(s) URL",
  );
}

/** POST a JSON action to the cloud function and unwrap its `{ ok, data }` reply. */
export async function callCloud(
  endpoint: string,
  body: CloudData,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<CloudData> {
  const timeoutMs = options.timeoutMs ?? 20000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...body, client: ACCOUNT_CLIENT_ID }),
      signal: options.signal ?? controller.signal,
    });
    const text = await response.text();
    let reply: CloudReply | undefined;
    try {
      reply = JSON.parse(text) as CloudReply;
    } catch {
      reply = undefined;
    }
    if (!reply || typeof reply.ok !== "boolean")
      throw new Failure(
        "CLOUD_BAD_RESPONSE",
        false,
        true,
        `http ${response.status}`,
      );
    if (!reply.ok)
      throw new Failure(
        reply.code || "CLOUD_ERROR",
        false,
        false,
        reply.message,
      );
    return reply.data ?? {};
  } catch (error) {
    if (error instanceof Failure) throw error;
    throw new Failure("CLOUD_UNREACHABLE", false, true, String(error));
  } finally {
    clearTimeout(timer);
  }
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function asNumber(value: unknown): number | undefined {
  const num = typeof value === "string" ? Number(value) : value;
  return typeof num === "number" && Number.isFinite(num) && num > 0
    ? num
    : undefined;
}

function asBoolean(value: unknown): boolean {
  return value === true || value === "true" || value === 1;
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string" && !!item.trim())
    .map((item) => item.trim());
}

export function normalizeSession(data?: CloudData): AccountSession {
  const account = (data?.account ?? data ?? {}) as CloudData;

const email = asString(account.email)?.toLowerCase();
  const token = asString(account.token);
  const tokenTs = asNumber(account.tokenTs ?? account.token_ts);
  if (!email || !token || !tokenTs) {
    throw new Failure("CLOUD_SESSION_INVALID", false, false, "incomplete session");
  }
  return { email, token, tokenTs };
}

export function normalizeIdentity(data?: CloudData): AccountIdentity {
  const account = (data?.account ?? data ?? {}) as CloudData;
  const email = asString(account.email)?.toLowerCase();
  if (!email)
    throw new Failure("ACCOUNT_IDENTITY_INVALID", false, false, "missing email");
  return {
    email,
    name: asString(account.name) ?? email,

roles: asStringList(account.roles),
    roleLabels: asStringList(account.roleLabels),
    homeName: asString(account.homeName),
    admin: asBoolean(account.admin),
    isRoot: asBoolean(account.isRoot),
    builtin: asBoolean(account.builtin),
    actorHash: asString(account.actorHash) ?? "",
    tokenTs: asNumber(account.tokenTs) ?? 0,
  };
}

/**
 * Wrap a cloud session into the single Bearer string MCP clients can store:
 * `nfacct.<base64url(email)>.<tokenTs>.<token>`.
 */
export function encodeAccountToken(session: AccountSession): string {
  const email = Buffer.from(session.email, "utf8").toString("base64url");
  const stamped = String(Math.trunc(session.tokenTs));
  return [ACCOUNT_TOKEN_PREFIX, email, stamped, session.token].join(".");
}

/** Inverse of {@link encodeAccountToken}; returns undefined for anything malformed. */
export function decodeAccountToken(raw: string): AccountSession | undefined {
  const parts = raw.trim().split(".");
  if (parts.length < 4) return undefined;
  const [prefix, encoded, stamped, ...rest] = parts;
  if (prefix !== ACCOUNT_TOKEN_PREFIX || !encoded || !stamped) return undefined;
  const token = rest.join(".");
  const tokenTs = Number(stamped);
  if (!token || !Number.isFinite(tokenTs) || tokenTs <= 0) return undefined;
  const email = Buffer.from(encoded, "base64url")
    .toString("utf8")
    .trim()
    .toLowerCase();
  if (!email.includes("@")) return undefined;
  return { email, token, tokenTs };
}

function sameToken(supplied: string, expected: string): boolean {
  // Hash first so the comparison stays constant time regardless of length.
  const left = createHash("sha256").update(supplied).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

/**
 * Bearer credential verifier. Locally issued deployment tokens (`nfr_...`)
 * keep working for on-prem installs, while account tokens (`nfacct....`) are
 * verified against the CloudBase `login` function and cached briefly so a busy
 * client cannot turn every request into an outbound call.
 */
export class AccountAuth {
  readonly endpoint: string;
  private readonly staticToken?: string;
  private readonly timeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly now: () => number;
  private readonly cache = new Map<
    string,
    { identity: AccountIdentity; expires: number }
  >();

  constructor(options: AccountAuthOptions = {}) {
    const token = options.token?.trim();
    this.staticToken = token ? token : undefined;
    this.endpoint = cloudEndpoint(options.endpoint);
    this.timeoutMs = options.timeoutMs ?? 20000;
    this.cacheTtlMs = options.cacheTtlMs ?? ACCOUNT_CACHE_TTL_MS;
    this.now = options.now ?? (() => Date.now());
  }

describe(): AccountAuthDescription {
    return {
      scheme: "Bearer",
      account_endpoint: this.endpoint,
      token_prefix: ACCOUNT_TOKEN_PREFIX,
      session_ttl_ms: ACCOUNT_SESSION_TTL_MS,
      static_token_enabled: Boolean(this.staticToken),
    };
  }

  hasStaticToken(): boolean {
    return Boolean(this.staticToken);
  }

/** Resolve a Bearer value into a verdict. Never throws. */
  async authenticate(supplied?: string): Promise<AuthResult> {
    const token = supplied?.trim();
    if (!token)
      return { authenticated: false, mode: "static", reason: "missing_token" };
    if (this.staticToken && sameToken(token, this.staticToken))
      return { authenticated: true, mode: "static" };
    if (!token.startsWith(ACCOUNT_TOKEN_PREFIX + "."))
      return { authenticated: false, mode: "static", reason: "unknown_token" };
    const session = decodeAccountToken(token);
    if (!session)
      return {
        authenticated: false,
        mode: "account",
        reason: "malformed_account_token",
      };
    const cached = this.cache.get(token);
    if (cached && cached.expires > this.now())
      return { authenticated: true, mode: "account", identity: cached.identity };

try {
      const identity = await this.verifySession(session);
      this.remember(token, identity);
      return { authenticated: true, mode: "account", identity };
    } catch (error) {
      const reason = error instanceof Failure ? error.code : String(error);
      return { authenticated: false, mode: "account", reason };
    }
  }

/** Verify an email session against the cloud function. */
  async verifySession(session: AccountSession): Promise<AccountIdentity> {
    if (this.now() - session.tokenTs > ACCOUNT_SESSION_TTL_MS)
      throw new Failure(
        "ACCOUNT_SESSION_EXPIRED",
        false,
        false,
        "session older than 30 days",
      );
    const data = await callCloud(
      this.endpoint,
      {
        action: "session-verify",
        email: session.email,
        token: session.token,
        tokenTs: session.tokenTs,
      },
      { timeoutMs: this.timeoutMs },
    );
    const identity = normalizeIdentity(data);
    if (identity.email !== session.email)
      throw new Failure(
        "ACCOUNT_SESSION_MISMATCH",
        false,
        false,
        "email mismatch",
      );
    return identity;
  }

private remember(token: string, identity: AccountIdentity) {
    if (this.cache.size >= 512) this.cache.clear();
    this.cache.set(token, { identity, expires: this.now() + this.cacheTtlMs });
  }
}
