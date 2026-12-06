import { randomBytes } from "node:crypto";
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { VERSION } from "./version.js";
import { AccountAuth } from "./account.js";

export const SERVER_NAME = "novaforge-remote-mcp";
export const ENDPOINT = "/mcp";
export const DISCOVERY = "/.well-known/novaforge-remote";

const defaultHosts = ["localhost", "127.0.0.1", "[::1]"];

export interface HttpOptions {
  host: string;
  port: number;
  /** Bearer verifier: local deployment token and/or NovaForge Cloud account. */
  auth: AccountAuth;
  allowedHosts: string[];
  allowedOrigins: string[];
  factory: Parameters<typeof createMcpHandler>[0];
  onerror?: (error: Error) => void;
}

export interface HttpHandle {
  url: string;
  host: string;
  port: number;
  close: () => Promise<void>;
}

function bearer(req: IncomingMessage) {
  const header = req.headers.authorization;
  if (!header) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || undefined;
}

function hostname(value: string) {
  try {
    return new URL(`http://${value}`).hostname;
  } catch {
    return undefined;
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
  });
  res.end(payload);
}

export function generateToken() {
  return `nfr_${randomBytes(24).toString("base64url")}`;
}

export function splitList(value?: string | string[]) {
  if (!value) return [];
  const parts = Array.isArray(value) ? value : [value];
  return parts
    .flatMap((part) => part.split(","))
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * NovaForge Remote MCP over Streamable HTTP.
 *
 * Differs from the upstream stdio-only entry point: it exposes an authenticated
 * network surface (`POST/GET/DELETE /mcp`), an unauthenticated liveness probe
 * (`GET /health`) and a machine-readable discovery document, so the NovaForge
 * website and remote gateways can attach without a local process spawn.
 */
export async function serveHttp(options: HttpOptions): Promise<HttpHandle> {
  const hosts = Array.from(new Set([...defaultHosts, ...options.allowedHosts]));
  const origins = new Set(options.allowedOrigins.map((o) => o.toLowerCase()));
  const started = Date.now();
  const sessions = new Set<string>();

  const handler = createMcpHandler(options.factory, {
    onerror: options.onerror ?? (() => undefined),
  });
  const node = toNodeHandler(handler, {
    onerror: options.onerror ?? (() => undefined),
  });

  const server = createHttpServer((req, res) => {
    void (async () => {
      const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
      if (origin && origins.has(origin.toLowerCase())) {
        res.setHeader("access-control-allow-origin", origin);
        res.setHeader("vary", "origin");
        res.setHeader("access-control-allow-credentials", "true");
        res.setHeader(
          "access-control-expose-headers",
          "mcp-session-id, mcp-protocol-version",
        );
      }
      if (req.method === "OPTIONS") {
        if (!origin || !origins.has(origin.toLowerCase())) {
          send(res, 403, { error: "origin_not_allowed" });
          return;
        }
        res.writeHead(204, {
          "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
          "access-control-allow-headers":
            "authorization, content-type, mcp-session-id, mcp-protocol-version, last-event-id",
          "access-control-max-age": "600",
        });
        res.end();
        return;
      }

      const name = hostname(String(req.headers.host ?? ""));
      if (!name || !hosts.includes(name)) {
        send(res, 403, { error: "host_not_allowed", host: name ?? null });
        return;
      }

      const path = new URL(req.url ?? "/", "http://localhost").pathname.replace(/\/+$/, "") || "/";

      if (path === "/health") {
        send(res, 200, {
          name: SERVER_NAME,
          version: VERSION,
          status: "ok",
          transport: "streamable-http",
          endpoint: ENDPOINT,
          uptime_seconds: Math.floor((Date.now() - started) / 1000),
        });
        return;
      }

      if (path === DISCOVERY) {
        send(res, 200, {
          name: SERVER_NAME,
          version: VERSION,
          provider: "NovaForge Studio",
          homepage: "https://231ljk.github.io/NovaForge-Studio/",
          repository: "https://github.com/231ljk/NovaForge-Remote",
          transport: { type: "streamable-http", endpoint: ENDPOINT },
          authentication: {
            header: "Authorization",
            ...options.auth.describe(),
            note: "接受 NovaForge Cloud 账号令牌（nfacct.*，由 CloudBase login 云函数签发）与部署令牌（nfr_*）。",
          },
          capabilities: { tools: true, resources: true, panels: true },
          allowed_origins: Array.from(origins),
        });
        return;
      }

      if (path !== ENDPOINT) {
        send(res, 404, { error: "not_found", endpoint: ENDPOINT, discovery: DISCOVERY });
        return;
      }

      const supplied = bearer(req);
      const verdict = await options.auth.authenticate(supplied);
      if (!verdict.authenticated) {
        res.setHeader("www-authenticate", 'Bearer realm="novaforge-remote"');
        send(res, 401, {
          error: "unauthorized",
          reason: verdict.reason ?? "unauthorized",
          mode: verdict.mode,
        });
        return;
      }

      const session = req.headers["mcp-session-id"];
      if (typeof session === "string" && session) sessions.add(session);
      // Passed through to tool handlers as authInfo; the transport never reads
      // credentials from headers on its own.
      (req as unknown as { auth: unknown }).auth = verdict.identity
        ? {
            token: supplied ?? "",
            clientId: verdict.identity.email,
            scopes: ["mcp", "account"],
            account: verdict.identity,
          }
        : {
            token: supplied ?? "",
            clientId: "novaforge-remote",
            scopes: ["mcp"],
          };
      await node(req, res);
    })().catch((error: Error) => {
      options.onerror?.(error);
      if (!res.headersSent) send(res, 500, { error: "internal_error" });
      else res.end();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host, () => {
      server.removeListener("error", reject);
      resolve();
    });
  });

  const address = server.address();
  const port = typeof address === "object" && address ? address.port : options.port;

  return {
    url: `http://${options.host === "0.0.0.0" ? "127.0.0.1" : options.host}:${port}${ENDPOINT}`,
    host: options.host,
    port,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await handler.close();
    },
  };
}