#!/usr/bin/env node
/*
 * @Author: DI JUNKUN
 * crossdesk-gateway: exposes the native CrossDesk automation agent to the
 * WeChat mini program over a single authenticated WebSocket.
 *
 *   node src/main.js --port 8765 --server crossdesk.app
 *
 * This process is the only part of the stack that knows both sides: it spawns
 * crossdesk-cli (native) and speaks the mini program envelope.
 */

import { randomBytes } from "node:crypto";
import process from "node:process";
import { AgentProcess } from "./native.js";
import { Session } from "./session.js";
import { GatewayServer } from "./server.js";

function parseArgs(argv) {
  const options = {
    host: "0.0.0.0",
    port: 8765,
    path: "/ws",
    token: "",
    nativeBinary: process.env.CROSSDESK_CLI ?? "crossdesk-cli",
    server: process.env.CROSSDESK_SERVER ?? "crossdesk.app",
    serverPort: 9099,
    mode: "observe",
    logDir: "",
    idleCloseMs: 300000,
    nativeArgs: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`missing value for ${arg}`);
      return value;
    };
    switch (arg) {
      case "--host":
        options.host = next();
        break;
      case "--port":
        options.port = Number(next());
        break;
      case "--path":
        options.path = next();
        break;
      case "--token":
        options.token = next();
        break;
      case "--native-binary":
      case "--cli":
        options.nativeBinary = next();
        break;
      case "--native-args":
        options.nativeArgs = next().split(",").filter(Boolean);
        break;
      case "--server":
        options.server = next();
        break;
      case "--server-port":
        options.serverPort = Number(next());
        break;
      case "--mode":
        options.mode = next() === "control" ? "control" : "observe";
        break;
      case "--log-dir":
        options.logDir = next();
        break;
      case "--idle-close-ms":
        options.idleCloseMs = Number(next());
        break;
      case "--help":
      case "-h":
        printHelp();
        process.exit(0);
        break;
      default:
        throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (!options.token) options.token = randomBytes(16).toString("hex");
  return options;
}

function printHelp() {
  process.stdout.write(
    `crossdesk-gateway

  node src/main.js [options]

  --host <addr>            listen address (default 0.0.0.0)
  --port <n>               listen port (default 8765)
  --path <p>               websocket path (default /ws)
  --token <secret>         access token; generated when omitted
  --native-binary <path>   crossdesk-cli executable
  --native-args <a,b>      extra leading args for a script host (tests only)
  --server <host>          CrossDesk server host
  --server-port <n>        CrossDesk server port
  --mode <observe|control> session mode requested on connect
  --log-dir <dir>          forwarded to the native agent
  --idle-close-ms <n>      close the device session when no viewer remains
`,
  );
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const gateway = new GatewayServer({
    ...options,
    createSession: () =>
      new Session(
        () =>
          new AgentProcess(options.nativeBinary, {
            server: options.server,
            port: options.serverPort,
            logDir: options.logDir || undefined,
            binaryArgs: options.nativeArgs,
          }),
      ),
  });

  await gateway.listen();
  const address = gateway.address;
  process.stdout.write(
    `crossdesk-gateway listening on ws://${address.address}:${address.port}${options.path}\n` +
      `token: ${options.token}\n`,
  );

  const shutdown = async () => {
    await gateway.close().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  process.stderr.write(`crossdesk-gateway failed: ${error?.message ?? error}\n`);
  process.exit(1);
});