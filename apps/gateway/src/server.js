/*
 * @Author: DI JUNKUN
 * Mini program transport.
 *
 * Envelope (JSON text frames):
 *   request  {"id":1,"method":"tap","params":{"x":0.5,"y":0.3}}
 *   ok       {"id":1,"ok":true,"result":{...}}
 *   error    {"id":1,"ok":false,"error":{"code":"NOT_READY","retryable":false}}
 *   event    {"event":"closed","device":"9 digits"}
 *
 * Frames are returned as base64 PNG inside `result` so a WeChat mini program can
 * feed them straight to an <image> or canvas without a native byte path.
 */

import { WebSocketServer } from "ws";
import { Failure } from "./native.js";

const DATA_URL = "image/png;base64,";

const MAX_MESSAGE_BYTES = 32 * 1024;
const METHODS = new Set([
  "status",
  "connect",
  "disconnect",
  "frame",
  "screenshot",
  "tap",
  "double_tap",
  "right_click",
  "long_press",
  "scroll",
  "drag",
  "text",
  "key",
  "hotkey",
  "release_inputs",
]);

function asObject(value) {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value))
    throw new Failure("INVALID_PARAMS");
  return value;
}

export class GatewayServer {
  #options;
  #server;
  #session;
  #owner = null;
  #idleTimer = null;

  constructor(options) {
    this.#options = options;
  }

  listen() {
    this.#server = new WebSocketServer({
      host: this.#options.host,
      port: this.#options.port,
      maxPayload: MAX_MESSAGE_BYTES,
      path: this.#options.path,
      // Mini program sockets do not send an Origin; token auth replaces it.
      verifyClient: (info, done) => {
        if (!this.#tokenMatches(info.req.url)) return done(false, 401, "unauthorized");
        done(true);
      },
    });
    this.#server.on("connection", (socket) => this.#attach(socket));
    return new Promise((resolve, reject) => {
      this.#server.once("listening", resolve);
      this.#server.once("error", reject);
    });
  }

  get address() {
    const info = this.#server?.address();
    return info && typeof info === "object" ? info : null;
  }

  #tokenMatches(url) {
    const token = this.#options.token;
    if (!token) return true;
    try {
      const parsed = new URL(url, "http://127.0.0.1");
      return parsed.searchParams.get("token") === token;
    } catch {
      return false;
    }
  }

  #attach(socket) {
    if (this.#owner && this.#owner.readyState === 1) {
      // One device lock per gateway: refuse a second viewer instead of stealing
      // the remote session.
      socket.send(
        JSON.stringify({
          id: 0,
          ok: false,
          error: { code: "SESSION_BUSY", retryable: true },
        }),
      );
      socket.close(1013, "busy");
      return;
    }
    this.#owner = socket;
    clearTimeout(this.#idleTimer);

    socket.on("message", (raw) => void this.#handle(socket, raw));
    socket.on("close", () => {
      if (this.#owner === socket) this.#owner = null;
      this.#scheduleIdleClose();
    });
    socket.on("error", () => socket.close());
  }

  #scheduleIdleClose() {
    clearTimeout(this.#idleTimer);
    this.#idleTimer = setTimeout(() => {
      if (!this.#owner) void this.#session?.close();
    }, this.#options.idleCloseMs);
  }

  async #handle(socket, raw) {
    let request;
    try {
      request = JSON.parse(raw.toString("utf8"));
    } catch {
      socket.send(
        JSON.stringify({ id: 0, ok: false, error: { code: "INVALID_JSON" } }),
      );
      return;
    }
    const id = Number.isSafeInteger(request?.id) ? request.id : 0;
    const method = typeof request?.method === "string" ? request.method : "";
    if (!METHODS.has(method)) {
      socket.send(
        JSON.stringify({ id, ok: false, error: { code: "UNKNOWN_METHOD" } }),
      );
      return;
    }
    try {
      const result = await this.#dispatch(method, asObject(request.params));
      socket.send(JSON.stringify({ id, ok: true, result: result ?? {} }));
    } catch (error) {
      const failure =
        error instanceof Failure ? error : new Failure("GATEWAY_ERROR");
      socket.send(
        JSON.stringify({
          id,
          ok: false,
          error: {
            code: failure.code,
            retryable: failure.retryable,
            side_effect_possible: failure.sideEffectPossible,
          },
        }),
      );
    }
  }

  async #dispatch(method, params) {
    if (method === "connect") {
      if (!this.#session) this.#session = this.#options.createSession();
      const result = await this.#session.connect({
        device: params.device,
        password: params.password,
        mode: params.mode,
        display: params.display,
      });
      return { state: this.#session.status, device: this.#session.device, native: result };
    }
    if (method === "disconnect") {
      await this.#session?.close();
      return { state: "closed" };
    }

    const session = this.#session;
    if (!session) throw new Failure("NOT_READY");

    switch (method) {
      case "status":
        return {
          state: session.status,
          device: session.device,
          native: session.status === "ready" ? await session.statusReport() : null,
        };
      case "frame": {
        const frame = await session.frame({ maxEdge: params.maxEdge ?? params.max_edge });
        if (frame.unchanged)
          return { unchanged: true, frameId: frame.frameId };
        return {
          unchanged: false,
          frameId: frame.frameId,
          generation: frame.generation,
          width: frame.width,
          height: frame.height,
          png: DATA_URL + frame.png.toString("base64"),
        };
      }
      case "screenshot": {
        const shot = await session.screenshot({ maxEdge: params.maxEdge ?? params.max_edge });
        return {
          observationId: shot.observationId,
          generation: shot.generation,
          width: shot.width,
          height: shot.height,
          png: DATA_URL + shot.png.toString("base64"),
        };
      }
      case "tap":
        return session.pointer("click", {
          x: params.x,
          y: params.y,
          button: params.button ?? "left",
          modifiers: params.modifiers,
        });
      case "double_tap":
        return session.pointer("double_click", {
          x: params.x,
          y: params.y,
          button: params.button ?? "left",
        });
      case "right_click":
        return session.pointer("click", { x: params.x, y: params.y, button: "right" });
      case "long_press":
        return session.longPress({ x: params.x, y: params.y, holdMs: params.holdMs });
      case "scroll":
        return session.pointer("scroll", {
          x: params.x,
          y: params.y,
          direction: params.direction ?? "down",
          ticks: params.ticks ?? 3,
        });
      case "drag":
        return session.drag({ path: params.path, durationMs: params.durationMs });
      case "text":
        return session.input({ type: "type_text", text: String(params.text ?? "") });
      case "key":
        return session.input({ type: "key_press", key: String(params.key ?? "") });
      case "hotkey":
        return session.input({ type: "hotkey", keys: params.keys ?? [] });
      case "release_inputs":
        return session.releaseInputs();
      default:
        throw new Failure("UNKNOWN_METHOD");
    }
  }

  async close() {
    clearTimeout(this.#idleTimer);
    await this.#session?.close();
    await new Promise((resolve) => this.#server?.close(resolve));
  }
}