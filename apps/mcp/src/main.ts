#!/usr/bin/env node
import { parseArgs } from "node:util";
import { VERSION } from "./version.js";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import {
  serveStdio,
  StdioServerTransport,
} from "@modelcontextprotocol/server/stdio";
import { DeviceStore, type Device } from "./store.js";
import { Sessions } from "./sessions.js";
import { BrowserPanel, pairBrowser, openURL } from "./browser.js";
import { createServer } from "./server.js";
import { TerminalPanel } from "./terminal.js";
import {
  serveHttp,
  generateToken,
  splitList,
  ENDPOINT,
  DISCOVERY,
  type HttpHandle,
} from "./http.js";
import { terminalView } from "./terminal-view.js";
import { AccountAuth, cloudEndpoint } from "./account.js";
import {
  panel,
  browserLaunch,
  parse,
  Failure,
  failure,
  uiConnect,
  videoOptions,
  unlockPassword,
  type Panel,
} from "./common.js";

async function setup(store: DeviceStore, view?: string) {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new Failure("SETUP_REQUIRES_TERMINAL");
  if (view) {
    const url = await pairBrowser(store.directory, view);
    if (!url) throw new Failure("PANEL_NOT_FOUND");
    if (await openURL(url)) process.stdout.write("浏览器配对入口已打开。\n");
    else
      process.stdout.write(
        `请在本机浏览器打开下方一次性链接（60 秒有效，不要发送到聊天）：\n${url}\n`,
      );
    return;
  }
  let hidden = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!hidden) process.stdout.write(chunk);
      done();
    },
  });
  const rl = createInterface({
    input: process.stdin,
    output,
    terminal: true,
    historySize: 0,
  });
  const question = async (label: string) => (await rl.question(label)).trim();
  try {
    const config = await store.config();
    process.stdout.write(
      "NovaForge Remote MCP · 本地设备配置\n密码只保存到系统凭据库，不写入设备配置。\n",
    );
    const name = await question("设备别名：");
    const previous = config.devices.find((d) => d.alias === name);
    const device = previous?.device_id ?? (await question("9 位设备 ID："));
    const server =
      previous?.server ??
      ((await question(`服务器 [${config.server}]：`)) || config.server);
    const port =
      previous?.port ??
      Number((await question(`端口 [${config.port}]：`)) || config.port);
    const permission = await question(
      "允许未来自动连接？[n / observe / control]：",
    );
    const environment = await question(
      "使用现有密码环境变量（留空使用系统凭据库）：",
    );
    let password: string | undefined;
    if (!environment) {
      hidden = true;
      process.stdout.write("访问密码（隐藏输入，可为空）：");
      try {
        password = await rl.question("");
      } finally {
        hidden = false;
        process.stdout.write("\n");
      }
    }
    parse(uiConnect, {
      device_id: device,
      label: name,
      server,
      port,
      password,
    });
    const d: Device = {
      alias: name,
      device_id: device,
      server,
      port,
      ...(permission === "observe" || permission === "control"
        ? { authorization: permission }
        : {}),
      ...(environment
        ? { credential: "environment", environment_variable: environment }
        : {}),
      ...(previous?.unlock_credential ? {
        unlock_credential: previous.unlock_credential,
        unlock_environment_variable: previous.unlock_environment_variable,
      } : {}),
    };
    let unlockSecret: string | undefined;
    if ((await question("配置锁屏密码，供 Agent 后续自动解锁？[y/N]：")).toLowerCase() === "y") {
      const variable = await question("锁屏密码环境变量名称（留空使用系统凭据库）：");
      if (variable) {
        d.unlock_credential = "environment";
        d.unlock_environment_variable = variable;
      } else {
        hidden = true;
        process.stdout.write("系统锁屏密码（隐藏输入）：");
        try { unlockSecret = parse(unlockPassword, await rl.question("")); }
        finally { hidden = false; process.stdout.write("\n"); }
      }
    }
    await store.save(d, password, unlockSecret);
    password = undefined;
    unlockSecret = undefined;
    process.stdout.write(
      "已保存。Agent 可调用 novaforge_list_devices；自动连接仍需有效授权和凭据。\n",
    );
  } finally {
    hidden = false;
    rl.close();
  }
}
async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    strict: true,
    options: {
      stdio: { type: "boolean" },
      panel: { type: "string" },
      "browser-launch": { type: "string" },
      "video-path": { type: "string" },
      "video-decoder": { type: "string" },
      "config-dir": { type: "string" },
      "native-binary": { type: "string" },
      "open-panel": { type: "boolean" },
      view: { type: "string" },
      "cell-aspect": { type: "string" },
      http: { type: "boolean" },
      "http-host": { type: "string" },
      "http-port": { type: "string" },
      "http-token": { type: "string" },
      "cloud-endpoint": { type: "string" },
      "http-allowed-host": { type: "string", multiple: true },
      "http-allowed-origin": { type: "string", multiple: true },
      help: { type: "boolean" },
      version: { type: "boolean" },
    },
  });
  if (values.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (values.help || !positionals.length) {
    process.stdout.write(
      "novaforge-remote-mcp serve --stdio [--panel auto|apps|browser|terminal|off] [--browser-launch auto|host|system] [--video-path browser|minirtc] [--video-decoder auto|software] [--config-dir directory]\nDefaults: --panel=auto --browser-launch=auto (Codex/DeepSeek Harness: host sidebar browser; other clients: local environment/system browser)\nExplicit host sidebar: --panel=browser --browser-launch=host\nSystem browser: --panel=browser --browser-launch=system\nnovaforge-remote-mcp serve --http [--http-host 127.0.0.1] [--http-port 8766] [--http-token TOKEN] [--http-allowed-host a,b] [--http-allowed-origin https://host] [--cloud-endpoint URL]\nHTTP mode serves POST/GET/DELETE /mcp (Streamable HTTP), GET /health and GET /.well-known/novaforge-remote\nHTTP defaults: host 127.0.0.1, port 8766; token from --http-token or NOVAFORGE_MCP_TOKEN, otherwise a one-off token is printed\nAccount auth: Bearer nfacct.* tokens are verified by the CloudBase login function (--cloud-endpoint / NOVAFORGE_CLOUD_ENDPOINT)\nnovaforge-remote-mcp view --view VIEW_ID [--config-dir directory] [--cell-aspect 0.5]\nnovaforge-remote-mcp setup [--config-dir directory]\nnovaforge-remote-mcp setup --open-panel --view VIEW_ID [--config-dir directory]\nDevelopment: --native-binary /absolute/path/to/novaforge-remote-cli\n",
    );
    return;
  }
  if (positionals.length !== 1 || !["serve", "setup", "view"].includes(positionals[0]!))
    throw new Failure("INVALID_COMMAND");
  const store = new DeviceStore(
    values["config-dir"] ?? process.env.NOVAFORGE_MCP_CONFIG_DIR,
  );
  await store.initialize();
  if (positionals[0] === "view") {
    if (!values.view) throw new Failure("VIEW_REQUIRED");
    await terminalView(store.directory, values.view, Number(values["cell-aspect"] ?? 0.5));
    return;
  }
  if (positionals[0] === "setup") {
    if (values["open-panel"] && !values.view)
      throw new Failure("VIEW_REQUIRED");
    await setup(store, values["open-panel"] ? values.view : undefined);
    return;
  }
  if (!values.stdio && !values.http) throw new Failure("TRANSPORT_REQUIRED");
  const config = await store.config();
  const policy: Panel = parse(
    panel,
    values.panel ?? config.panel,
  );
  const launch = parse(browserLaunch, values["browser-launch"] ?? "auto");
  // Other explicit panel policies do not use the browser launch default.
  // auto resolves per client when a browser panel is opened.
  if (values["browser-launch"] === "host" && !["auto", "browser"].includes(policy))
    throw new Failure("BROWSER_LAUNCH_REQUIRES_BROWSER");
  const sessions = new Sessions(
    store,
    policy,
    values["native-binary"] ?? process.env.NOVAFORGE_NATIVE_BINARY,
    parse(videoOptions, {
      decode_path: values["video-path"] ?? config.video.decode_path,
      decoder: values["video-decoder"] ?? config.video.decoder,
    }),
  );
  const browser = new BrowserPanel(sessions, launch);
  const terminal = new TerminalPanel(sessions);
  const factory = () => createServer(sessions, browser, terminal);
  const onerror = () =>
    process.stderr.write("novaforge-remote-mcp: protocol error\n");
  let handle: { close: () => Promise<void> } | undefined;
  let http: HttpHandle | undefined;
  if (values.http) {
    const configured = values["http-token"] ?? process.env.NOVAFORGE_MCP_TOKEN;
    const token = configured ?? generateToken();
    const account = new AccountAuth({
      token,
      endpoint: cloudEndpoint(values["cloud-endpoint"]),
    });
    http = await serveHttp({
      host:
        values["http-host"] ?? process.env.NOVAFORGE_MCP_HOST ?? "127.0.0.1",
      port: Number(values["http-port"] ?? process.env.NOVAFORGE_MCP_PORT ?? 8766),
      auth: account,
      allowedHosts: splitList(
        values["http-allowed-host"] ?? process.env.NOVAFORGE_MCP_ALLOWED_HOSTS,
      ),
      allowedOrigins: splitList(
        values["http-allowed-origin"] ?? process.env.NOVAFORGE_MCP_ALLOWED_ORIGINS,
      ),
      factory,
      onerror,
    });
    process.stdout.write(
      `NovaForge Remote MCP listening on http://${http.host}:${http.port}\n` +
        `  mcp endpoint   ${ENDPOINT} (Streamable HTTP, Bearer auth)\n` +
        `  health         /health\n` +
        `  discovery      ${DISCOVERY}\n` +
        `  bearer auth    deployment token (nfr_*) + NovaForge Cloud account (nfacct.*)\n` +
        `  account verify ${account.endpoint}\n`,
    );
    if (!configured)
      process.stdout.write(
        `  runtime token (printed once, store it now): ${token}\n`,
      );
  }
  if (values.stdio)
    handle = serveStdio(factory, {
      transport: new StdioServerTransport(),
      onerror,
    });
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    await terminal.close();
    await browser.close();
    await sessions.close();
    if (http) await http.close();
    if (handle) await handle.close();
  };
  if (values.stdio)
    process.stdin.once("end", () => {
      void close();
    });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.once(signal, () => {
      void close().finally(() => {
        process.exitCode = 0;
      });
    });
  process.once("uncaughtException", () => {
    process.stderr.write("novaforge-remote-mcp: INTERNAL_ERROR\n");
    void close().finally(() => {
      process.exitCode = 1;
    });
  });
}
main().catch((error) => {
  const result = failure(error);
  process.stderr.write(`novaforge-remote-mcp: ${result.code}${result.reason ? ` (${result.reason})` : ""}\n`);
  process.exitCode = 1;
});
