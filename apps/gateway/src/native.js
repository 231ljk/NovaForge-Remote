/*
 * @Author: DI JUNKUN
 * Native agent process: owns a crossdesk-cli "agent" child and speaks the
 * private line-delimited JSON-RPC protocol documented in
 * apps/cli/docs/automation-protocol.md.
 *
 * Nothing here knows about WeChat or WebSocket; the gateway layers above
 * translate mini program commands into these calls.
 */

import { spawn } from "node:child_process";
import { Buffer } from "node:buffer";

export const AUTOMATION_PROTOCOL = "crossdesk-automation/1";

export class Failure extends Error {
  constructor(code, options = {}) {
    super(code);
    this.name = "Failure";
    this.code = code;
    this.sideEffectPossible = !!options.sideEffectPossible;
    this.retryable = !!options.retryable;
  }
}

const MAX_REQUEST_BYTES = 64 * 1024;
const MAX_PENDING = 32;
const MAX_STDIN_BACKLOG = 256 * 1024;

// A reply is `{id, ok:true, result}` or `{id, ok:false, error:{code,...}}`.
function parseReply(text) {
  const reply = JSON.parse(text);
  if (
    !reply ||
    !Number.isSafeInteger(reply.id) ||
    reply.id < 0 ||
    typeof reply.ok !== "boolean" ||
    (reply.ok &&
      (!reply.result ||
        typeof reply.result !== "object" ||
        Array.isArray(reply.result))) ||
    (!reply.ok &&
      (!reply.error || typeof reply.error.code !== "string"))
  )
    throw new Error("INVALID_REPLY");
  return reply;
}

export class AgentProcess {
  #child;
  #pending = new Map();
  #sequence = 0;
  #chunks = [];
  #buffered = 0;
  #closed = false;
  #exited = false;
  #closing;

  /** Assignable hook invoked once the native process is gone. */
  onExit = null;

  constructor(binary, options = {}) {
    const args = [
      // Extra leading arguments exist so tests can run a script host instead of
      // a compiled binary; production passes none.
      ...(options.binaryArgs ?? []),
      "agent",
      "--stdio",
      "--password-fd",
      "3",
      "--video-ws",
      "--server",
      options.server ?? "crossdesk.app",
      "--port",
      String(options.port ?? 9099),
    ];
    if (options.logDir) args.push("--log-dir", options.logDir);

    this.onExit = options.onExit ?? null;
    this.#child = spawn(binary, args, {
      stdio: ["pipe", "pipe", "ignore", "pipe"],
      shell: false,
      windowsHide: true,
      env: { ...process.env, ...(options.env ?? {}) },
    });

    this.#child.stdout.on("data", (part) => this.#receive(part));
    this.#child.stdin.on("error", () => this.#fail());
    // Slot 3 is the dedicated credential channel; it must stay a pipe.
    this.#child.stdio[3]?.on("error", () => this.#fail());
    this.#child.once("error", () => this.#fail());
    this.#child.once("close", () => {
      this.#exited = true;
      this.#fail();
      this.onExit?.();
    });
    this.#child.stdout.once("end", () => this.#fail());
  }

  get closed() {
    return this.#closed;
  }

  /** Performs the handshake so capability flags are available to callers. */
  async hello(timeout = 5000) {
    const reply = await this.request(
      "hello",
      { protocol: AUTOMATION_PROTOCOL },
      timeout,
    );
    if (
      reply.protocol !== AUTOMATION_PROTOCOL ||
      reply.video_transport !== "loopback-websocket/1"
    )
      throw new Failure("NATIVE_PROTOCOL_MISMATCH");
    return reply;
  }

  /**
   * Opens the remote session. `password` travels only through file descriptor
   * 3 and is never part of a JSON request.
   */
  async connect(
    { device, password, mode = "observe", display = 0, decodePath, decoder },
    timeout = 12000,
  ) {
    if (typeof password !== "string" || password.length === 0)
      throw new Failure("INVALID_CREDENTIAL");
    if (Buffer.byteLength(password) > 256 || /[\0\r\n]/.test(password))
      throw new Failure("INVALID_CREDENTIAL");

    const params = { device, mode, display };
    if (decodePath) params.decode_path = decodePath;
    if (decoder) params.decoder = decoder;

    const secret = Buffer.from(`${password}\n`, "utf8");
    const channel = this.#child.stdio[3];
    if (!channel || channel.destroyed) throw new Failure("SESSION_CLOSED");
    channel.end(secret, () => secret.fill(0));
    return this.request("connect", params, timeout);
  }

  request(method, args = {}, timeout = 8000) {
    if (this.#closed && method !== "disconnect")
      return Promise.reject(new Failure("SESSION_CLOSED"));
    if (this.#pending.size >= MAX_PENDING)
      return Promise.reject(new Failure("BUSY", { retryable: true }));

    const payload = JSON.stringify({ id: ++this.#sequence, method, ...args });
    if (Buffer.byteLength(payload) > MAX_REQUEST_BYTES)
      return Promise.reject(new Failure("REQUEST_TOO_LARGE"));
    const stdin = this.#child.stdin;
    if (!stdin || stdin.destroyed)
      return Promise.reject(new Failure("SESSION_CLOSED"));
    if (stdin.writableLength > MAX_STDIN_BACKLOG)
      return Promise.reject(new Failure("BUSY", { retryable: true }));

    const id = this.#sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        const timeoutError = new Failure("NATIVE_TIMEOUT", { retryable: true });
        timeoutError.method = method;
        reject(timeoutError);
      }, timeout);
      this.#pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      stdin.write(`${payload}\n`);
    });
  }

  #receive(part) {
    let start = 0;
    while (start < part.length) {
      const end = part.indexOf(10, start);
      if (end < 0) {
        this.#chunks.push(part.subarray(start));
        this.#buffered += part.length - start;
        if (this.#buffered > 32 * 1024 * 1024) {
          this.#fail();
          this.#child.kill();
        }
        return;
      }
      const slice = part.subarray(start, end);
      const line =
        this.#chunks.length === 0
          ? slice
          : Buffer.concat([...this.#chunks, slice], this.#buffered + slice.length);
      this.#chunks = [];
      this.#buffered = 0;
      start = end + 1;
      let reply;
      try {
        reply = parseReply(line.toString("utf8"));
      } catch {
        this.#fail();
        this.#child.kill();
        return;
      }
      const pending = this.#pending.get(reply.id);
      if (!pending) continue;
      this.#pending.delete(reply.id);
      if (reply.ok) pending.resolve(reply.result);
      else
        pending.reject(
          new Failure(
            /^[A-Z0-9_]+$/.test(reply.error.code)
              ? reply.error.code
              : "NATIVE_ERROR",
            {
              sideEffectPossible: !!reply.error.side_effect_possible,
              retryable: !!reply.error.retryable,
            },
          ),
        );
    }
  }

  #fail() {
    if (this.#closed) return;
    this.#closed = true;
    this.#chunks = [];
    this.#buffered = 0;
    for (const pending of this.#pending.values())
      pending.reject(new Failure("SESSION_CLOSED"));
    this.#pending.clear();
  }

  close() {
    if (this.#closing) return this.#closing;
    this.#closing = (async () => {
      if (!this.#closed)
        await this.request("disconnect", {}, 1000).catch(() => {});
      this.#child.stdin?.end();
      if (
        !this.#exited &&
        this.#child.exitCode === null &&
        this.#child.signalCode === null
      )
        await new Promise((resolve) => {
          const kill = setTimeout(() => this.#child.kill("SIGKILL"), 2000);
          this.#child.once("close", () => {
            clearTimeout(kill);
            resolve();
          });
        });
      this.#fail();
    })();
    return this.#closing;
  }
}