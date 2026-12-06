/*
 * @Author: DI JUNKUN
 * Session: one remote device bound to one native agent process.
 *
 * The mini program never sees CrossDesk's own protocol. It sends normalized
 * coordinates (0..1) and high level intents; everything below translates that
 * into observation-relative pixels and `action` calls, because the native
 * automation layer only accepts coordinates measured on a fresh screenshot.
 */

import { randomUUID } from "node:crypto";
import { Failure } from "./native.js";

const DEFAULT_PREVIEW_EDGE = 960;
const DEFAULT_CAPTURE_EDGE = 960;
// The native side rejects actions whose observation is older than 2s, so a
// capture is taken immediately before every pointer action.
const OBSERVATION_EDGE = 960;

function normalized(value, name) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1)
    throw new Failure(`INVALID_${name.toUpperCase()}`);
  return number;
}

function pixel(value, size) {
  return Math.min(Math.max(Math.floor(value * size), 0), size - 1);
}

export class Session {
  #agent;
  #status = "idle";
  #device = null;
  #frameId = 0;
  #generation = 0;
  #lastFrame = null;

  constructor(agentFactory) {
    this.#agent = agentFactory();
    this.#agent.onExit?.(() => {
      this.#status = "closed";
      this.#lastFrame = null;
    });
  }

  get status() {
    return this.#status;
  }

  get device() {
    return this.#device;
  }

  /** Opens the remote session and waits until the control channel is ready. */
  async connect({ device, password, mode = "observe", display = 0 }) {
    if (this.#status !== "idle") throw new Failure("ALREADY_CONNECTED");
    if (!/^\d{9}$/.test(String(device ?? ""))) throw new Failure("INVALID_DEVICE");
    this.#device = String(device);
    this.#status = "connecting";
    try {
      await this.#agent.hello();
      const result = await this.#agent.connect({
        device: this.#device,
        password,
        mode: mode === "control" ? "control" : "observe",
        display,
      });
      await this.#waitReady();
      this.#status = "ready";
      return result;
    } catch (error) {
      this.#status = "failed";
      throw error;
    }
  }

  async #waitReady(timeout = 20000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const status = await this.#agent.request("status", {}, 4000);
      if (status.state === "ready") return status;
      if (status.state === "failed" || status.state === "closed")
        throw new Failure("CONNECT_FAILED");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Failure("CONNECT_TIMEOUT");
  }

  statusReport() {
    return this.#agent.request("status", {}, 4000);
  }

  /**
   * Returns the next available frame as PNG bytes. Uses `preview` with
   * `after_frame_id` so a stationary desktop costs a few bytes instead of a
   * full image, which matters on a phone link.
   */
  async frame({ maxEdge = DEFAULT_PREVIEW_EDGE } = {}) {
    this.#requireReady();
    const edge = Math.min(Math.max(Number(maxEdge) || DEFAULT_PREVIEW_EDGE, 64), 960);
    const request = { max_edge: edge };
    if (this.#frameId) request.after_frame_id = this.#frameId;

    const reply = await this.#agent.request("preview", request, 5000);
    if (reply.unchanged) return { unchanged: true, frameId: this.#frameId };

    const metadata = reply.metadata ?? {};
    this.#frameId = Number(metadata.frame_id) || this.#frameId;
    this.#generation = Number(metadata.generation) || this.#generation;
    const image = Buffer.from(String(reply.data ?? ""), "base64");
    this.#lastFrame = {
      width: metadata.image_size?.width ?? 0,
      height: metadata.image_size?.height ?? 0,
      generation: this.#generation,
      frameId: this.#frameId,
    };
    return {
      unchanged: false,
      frameId: this.#frameId,
      generation: this.#generation,
      width: this.#lastFrame.width,
      height: this.#lastFrame.height,
      metadata,
      png: image,
    };
  }

  /** Full-quality capture; also the only source of an `observation_id`. */
  async screenshot({ maxEdge = DEFAULT_CAPTURE_EDGE } = {}) {
    return this.#capture(maxEdge);
  }

  async #capture(maxEdge) {
    this.#requireReady();
    const edge = Math.min(Math.max(Number(maxEdge) || DEFAULT_CAPTURE_EDGE, 64), 2048);
    const reply = await this.#agent.request("screenshot", { max_edge: edge }, 8000);
    const metadata = reply.metadata ?? {};
    return {
      observationId: metadata.observation_id,
      generation: Number(metadata.generation) || 0,
      width: metadata.image_size?.width ?? 0,
      height: metadata.image_size?.height ?? 0,
      metadata,
      png: Buffer.from(String(reply.data ?? ""), "base64"),
    };
  }

  /**
   * Runs one pointer action at normalized coordinates. A capture is taken first
   * so the observation the action refers to is guaranteed to be fresh.
   */
  async pointer(type, { x, y, ...extra } = {}) {
    this.#requireReady();
    const nx = normalized(x, "x");
    const ny = normalized(y, "y");
    const capture = await this.#capture(OBSERVATION_EDGE);
    if (!capture.observationId) throw new Failure("STALE_OBSERVATION");
    const action = {
      type,
      x: pixel(nx, capture.width),
      y: pixel(ny, capture.height),
      ...extra,
    };
    return this.#action(action, capture.observationId);
  }

  /**
   * Press-and-hold. Expressed as a two-step sequence because the native layer
   * has no dedicated long-press action; `interval_ms` is what creates the hold.
   */
  async longPress({ x, y, holdMs = 500 } = {}) {
    this.#requireReady();
    const nx = normalized(x, "x");
    const ny = normalized(y, "y");
    const capture = await this.#capture(OBSERVATION_EDGE);
    if (!capture.observationId) throw new Failure("STALE_OBSERVATION");
    const point = { x: pixel(nx, capture.width), y: pixel(ny, capture.height) };
    return this.#action(
      {
        type: "sequence",
        interval_ms: Math.min(Math.max(Number(holdMs) || 500, 0), 500),
        actions: [
          { type: "mouse_down", x: point.x, y: point.y },
          { type: "mouse_up", x: point.x, y: point.y },
        ],
      },
      capture.observationId,
    );
  }

  /** Swipes/drags along normalized points, converted into an absolute path. */
  async drag({ path, durationMs = 400 } = {}) {
    this.#requireReady();
    if (!Array.isArray(path) || path.length < 2 || path.length > 64)
      throw new Failure("INVALID_PATH");
    const capture = await this.#capture(OBSERVATION_EDGE);
    if (!capture.observationId) throw new Failure("STALE_OBSERVATION");
    const points = path.map((point) => ({
      x: pixel(normalized(point?.x, "x"), capture.width),
      y: pixel(normalized(point?.y, "y"), capture.height),
    }));
    return this.#action(
      {
        type: "drag",
        path: points,
        duration_ms: Math.min(Math.max(Number(durationMs) || 400, 100), 30000),
      },
      capture.observationId,
    );
  }

  /** Keyboard-only actions do not need a fresh observation. */
  async input(action) {
    this.#requireReady();
    return this.#action(action, undefined);
  }

  #action(action, observationId) {
    const request = { operation_id: randomUUID(), action };
    if (observationId) request.observation_id = observationId;
    return this.#agent.request("action", request, 15000);
  }

  async releaseInputs() {
    this.#requireReady();
    return this.#agent.request("release_inputs", {}, 4000);
  }

  #requireReady() {
    if (this.#status !== "ready") throw new Failure("NOT_READY");
  }

  async close() {
    this.#status = "closing";
    await this.#agent.close().catch(() => {});
    this.#status = "closed";
  }
}