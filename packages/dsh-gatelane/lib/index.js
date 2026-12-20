// packages/dsh-gatelane/src/host.ts
import { defineTool } from "@deepseek-ai/dsh-tools";

// packages/dsh-gatelane/src/register.ts
import { spawn } from "child_process";

// packages/dsh-gatelane/src/mapping.ts
var DSH_TOOL_COMMANDS = {
  gatelane_spec_check: ["spec", "check"],
  gatelane_card_check: ["card", "check"],
  gatelane_card_list: ["card", "list"],
  gatelane_dag_show: ["dag", "show"],
  gatelane_dag_check: ["dag", "check"],
  gatelane_dispatch: ["dispatch"],
  gatelane_verify: ["verify"],
  gatelane_gate_pr: ["gate", "pr"],
  gatelane_status: ["status"],
  gatelane_next: ["next"],
  gatelane_agent_report: ["agent", "report"],
  gatelane_agent_list: ["agent", "list"]
};
function buildToolCommand(tool, params = {}) {
  const base = DSH_TOOL_COMMANDS[tool];
  if (!base) return null;
  const out = [...base];
  if (params.card) {
    if (tool === "gatelane_gate_pr" || tool === "gatelane_agent_report") {
      out.push("--card", params.card);
    } else if (tool === "gatelane_dispatch" || tool === "gatelane_verify" || tool === "gatelane_spec_check" || tool === "gatelane_card_check") {
      out.push(params.card);
    }
  }
  if (params.args?.length) out.push(...params.args);
  out.push("--json");
  return out;
}
function parseEnvelope(stdout) {
  try {
    const o = JSON.parse(stdout);
    if (!o || typeof o !== "object" || typeof o.ok !== "boolean") return null;
    return o;
  } catch {
    return null;
  }
}

// packages/dsh-gatelane/src/register.ts
var TOOL_DESCRIPTIONS = {
  gatelane_spec_check: "GateLane \u89C4\u683C\u68C0\u67E5\uFF08S001\u2013S005\uFF09\u3002card \u4E3A\u89C4\u683C id\uFF1B\u7B49\u4EF7\u4E8E `gatelane spec check <id> --json`\u3002",
  gatelane_card_check: "GateLane \u4EFB\u52A1\u5361 DoR/lint \u68C0\u67E5\uFF08C001\u2013C015\uFF09\u3002card \u4E3A\u4EFB\u52A1\u5361 id\uFF1B\u7B49\u4EF7\u4E8E `gatelane card check <id> --json`\u3002",
  gatelane_card_list: "GateLane \u4EFB\u52A1\u5361\u5217\u8868\u3002\u53EF\u7528 args \u8FFD\u52A0 `--status`\u3001`--wave` \u7B49\u8FC7\u6EE4\u53C2\u6570\u3002",
  gatelane_dag_show: "GateLane DAG \u5C55\u793A\uFF08\u6CE2\u6B21\u3001\u5173\u952E\u8DEF\u5F84\u3001\u5E76\u884C\u5206\u7EC4\uFF09\u3002\u53EF\u7528 args \u8FFD\u52A0 `--format md|mermaid|dot`\u3002",
  gatelane_dag_check: "GateLane DAG \u89C4\u5219\u68C0\u67E5\uFF08D001\u2013D008\uFF1A\u73AF\u3001\u51B2\u7A81\u3001\u5171\u4EAB\u6587\u4EF6\u3001WIP\u3001\u7C92\u5EA6\u3001\u7B26\u53F7\u552F\u4E00\uFF09\u3002",
  gatelane_dispatch: "GateLane \u6D3E\u5355\uFF1A\u6821\u9A8C\u5C31\u7EEA/WIP/\u69FD\u4F4D/\u8BA1\u5212\u95E8/\u51B2\u7A81\uFF0C\u521B\u5EFA worktree \u4E0E\u6D3E\u5355\u5305\u5E76\u7F6E\u4E3A in_progress\u3002card \u5FC5\u586B\u3002",
  gatelane_verify: "GateLane \u9A8C\u8BC1\uFF1A\u8FD0\u884C\u5361\u7247 verify_commands\uFF0C\u5199\u5165\u5E26 HEAD \u7684\u8BC1\u636E\u5E76\u8F93\u51FA AC \u5BF9\u8D26\u8868\u3002card \u5FC5\u586B\u3002",
  gatelane_gate_pr: "GateLane PR \u95E8\u7981\uFF08G001\u2013G012\uFF09\uFF1A\u6309 diff \u89C4\u5219\u5224\u5B9A\u3002card \u53EF\u9009\uFF08\u7F3A\u7701\u4ECE\u5206\u652F\u540D\u89E3\u6790\uFF09\u3002",
  gatelane_status: "GateLane \u7EC8\u7AEF\u770B\u677F\uFF1A\u5361\u72B6\u6001\u3001WIP\u3001\u963B\u585E\u3001Gate \u7EDF\u8BA1\u4E0E\u4E0B\u4E00\u6B65\u3002",
  gatelane_next: "GateLane \u63A8\u8350\u4E0B\u4E00\u5F20\u53EF\u6D3E\u5355\u7684\u5361\u3002\u53EF\u7528 args \u8FFD\u52A0 `--n 3`\u3002",
  gatelane_agent_report: "GateLane Agent \u8FD0\u884C\u6001\u4E0A\u62A5\uFF1Acard \u4EE5 --card \u4F20\u5165\uFF1B`--state`\u3001`--step`\u3001`--note` \u7B49\u7ECF args \u4F20\u5165\u3002",
  gatelane_agent_list: "GateLane \u5F53\u524D Agent \u4E0E\u69FD\u4F4D\u5217\u8868\uFF08slots: used/total\uFF09\u3002"
};
function shellQuote(value) {
  if (value === "") return '""';
  if (!/[\s&|<>^()%!]/.test(value)) return value;
  return `"${value.replace(/"/g, '\\"')}"`;
}
function isJavaScriptCli(cli) {
  return /\.(?:[cm]?js)$/i.test(cli);
}
function runCli(cli, argv, options) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    const stdio = ["ignore", "pipe", "pipe"];
    let child;
    if (isJavaScriptCli(cli)) {
      if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = "1";
      const file = process.execPath;
      const args = [cli, ...argv];
      if (process.platform === "win32") {
        const line = [file, ...args].map(shellQuote).join(" ");
        child = spawn("cmd.exe", ["/d", "/s", "/c", `"${line}"`], {
          cwd: options.cwd,
          env,
          stdio,
          windowsHide: true,
          windowsVerbatimArguments: true
        });
      } else {
        child = spawn(file, args, { cwd: options.cwd, env, stdio });
      }
    } else if (process.platform === "win32") {
      const line = [cli, ...argv].map(shellQuote).join(" ");
      child = spawn("cmd.exe", ["/d", "/s", "/c", `"${line}"`], {
        cwd: options.cwd,
        env,
        stdio,
        windowsHide: true,
        windowsVerbatimArguments: true
      });
    } else {
      child = spawn(cli, argv, { cwd: options.cwd, env, stdio });
    }
    let stdout = "";
    let stderr = "";
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk;
    });
    const onAbort = () => {
      try {
        child.kill();
      } catch {
      }
    };
    const signal = options.signal;
    let listener;
    if (signal) {
      if (signal.aborted) onAbort();
      else {
        listener = onAbort;
        signal.addEventListener("abort", listener, { once: true });
      }
    }
    child.on("error", (error) => {
      if (signal && listener) signal.removeEventListener("abort", listener);
      reject(error);
    });
    child.on("close", (code) => {
      if (signal && listener) signal.removeEventListener("abort", listener);
      resolve({ exitCode: typeof code === "number" ? code : 1, stdout, stderr });
    });
  });
}
async function resolveWorkdir(ctx, requested, exec) {
  if (requested) return requested;
  const service = typeof ctx.get === "function" ? ctx.get("workingDirectory") : void 0;
  const ensure = service?.ensure;
  if (typeof ensure === "function" && exec?.agent) {
    try {
      return await ensure.call(service, exec.agent, exec.signal);
    } catch {
    }
  }
  return void 0;
}
function hostError(command, message, hint) {
  return JSON.stringify({
    ok: false,
    command,
    data: null,
    issues: [{ rule: "HOST", message, ...hint ? { hint } : {} }]
  });
}
function registerTools(ctx, defineTool2, options = {}) {
  const cli = options.cli ?? "gatelane";
  const run = options.run ?? ((argv, runOptions) => runCli(cli, argv, runOptions));
  const names = Object.keys(DSH_TOOL_COMMANDS);
  for (const toolName of names) {
    ctx.tools.register(
      defineTool2({
        name: toolName,
        description: TOOL_DESCRIPTIONS[toolName] ?? `GateLane CLI\uFF1Agatelane ${DSH_TOOL_COMMANDS[toolName].join(" ")} --json`,
        parameters: {
          card: {
            type: "string",
            description: "\u4EFB\u52A1\u5361/\u89C4\u683C ID\uFF08dispatch\u3001verify\u3001card_check\u3001spec_check \u4E3A\u4F4D\u7F6E\u53C2\u6570\uFF1Bgate_pr\u3001agent_report \u4E3A --card\uFF09"
          },
          args: {
            type: "array",
            items: { type: "string" },
            description: '\u9644\u52A0 gatelane CLI \u53C2\u6570\uFF0C\u539F\u6837\u8FFD\u52A0\u5728 --json \u4E4B\u524D\uFF0C\u4F8B\u5982 ["--state","working","--step","\u7F16\u8F91\u4EE3\u7801"]'
          },
          workdir: {
            type: "string",
            description: "GateLane \u9879\u76EE\u6839\u76EE\u5F55\uFF08\u542B .gatelane \u7684\u76EE\u5F55\uFF09\uFF1B\u7F3A\u7701\u4F7F\u7528\u5F53\u524D\u4F1A\u8BDD\u5DE5\u4F5C\u533A"
          }
        },
        output: {
          schema: { type: "string" },
          render: (_args, value) => [{ type: "text", text: value }]
        },
        async execute(args, exec) {
          const argv = buildToolCommand(toolName, { card: args.card, args: args.args });
          if (!argv) return hostError(toolName, `\u672A\u77E5\u5DE5\u5177\uFF1A${toolName}`);
          const commandText = ["gatelane", ...argv].join(" ");
          const cwd = await resolveWorkdir(ctx, args.workdir, exec);
          let result;
          try {
            result = await run(argv, { cwd, signal: exec?.signal });
          } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            return hostError(
              commandText,
              `\u65E0\u6CD5\u6267\u884C gatelane\uFF1A${detail}`,
              "\u8BF7\u786E\u8BA4\u5DF2\u5B89\u88C5 gatelane \u5E76\u5728 PATH \u4E2D\uFF0C\u6216\u8BBE\u7F6E\u73AF\u5883\u53D8\u91CF GATELANE_CLI \u6307\u5411 CLI \u5165\u53E3\uFF08\u5982 dist/cli.js\uFF09"
            );
          }
          const envelope = parseEnvelope(result.stdout);
          if (envelope) {
            return JSON.stringify({
              ok: envelope.ok,
              command: envelope.command ?? commandText,
              data: envelope.data ?? null,
              issues: envelope.issues ?? []
            });
          }
          const stderr = (result.stderr || "").trim();
          const notFound = result.exitCode !== 0 && /not recognized|not found|ENOENT|不是内部或外部命令/i.test(stderr);
          return JSON.stringify({
            ok: false,
            command: commandText,
            data: { exitCode: result.exitCode, stderr: stderr.slice(0, 2e3) },
            issues: [
              {
                rule: "HOST",
                message: notFound ? "\u65E0\u6CD5\u6267\u884C gatelane\uFF1A\u547D\u4EE4\u672A\u627E\u5230" : `gatelane \u8F93\u51FA\u4E0D\u662F\u5408\u6CD5 JSON\uFF08exit ${result.exitCode}\uFF09`,
                hint: notFound ? "\u8BF7\u786E\u8BA4\u5DF2\u5B89\u88C5 gatelane \u5E76\u5728 PATH \u4E2D\uFF0C\u6216\u8BBE\u7F6E\u73AF\u5883\u53D8\u91CF GATELANE_CLI \u6307\u5411 CLI \u5165\u53E3\uFF08\u5982 dist/cli.js\uFF09" : "\u8BF7\u786E\u8BA4 workdir \u6307\u5411 GateLane \u9879\u76EE\u6839\u76EE\u5F55\uFF08\u542B .gatelane\uFF09\uFF0C\u5E76\u67E5\u770B stderr"
              }
            ]
          });
        }
      })
    );
  }
  return names;
}

// packages/dsh-gatelane/src/panel.ts
var DEFAULT_BOARD_URL = "http://127.0.0.1:4173";
var PANEL_ROUTE = "/api/gatelane/panel";
var LOOPBACK_HOSTS = ["127.0.0.1", "localhost", "::1", "[::1]"];
function normalizeBoardBase(input) {
  if (typeof input !== "string") return null;
  const raw = input.trim();
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  if (!LOOPBACK_HOSTS.includes(host)) return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== "/" && url.pathname !== "") return null;
  return `${url.protocol}//${url.host}`;
}
function errorMessage(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}
async function fetchJsonWithTimeout(fetchImpl, url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (error) {
    if (controller.signal.aborted) throw new Error(`\u8BF7\u6C42\u8D85\u65F6\uFF08${timeoutMs}ms\uFF09`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
function defaultFetchJson() {
  return (url, init) => fetch(url, init);
}
async function loadPanelPayload(base, projectId, deps = {}) {
  const normalized = normalizeBoardBase(base);
  if (!normalized) throw new Error("\u770B\u677F\u5730\u5740\u5FC5\u987B\u662F\u672C\u673A\u56DE\u73AF\u5730\u5740\uFF0C\u4F8B\u5982 http://127.0.0.1:4173");
  const fetchImpl = deps.fetchImpl ?? defaultFetchJson();
  const timeoutMs = deps.timeoutMs ?? 4e3;
  let workspace;
  let requirements;
  let bugs;
  try {
    const [ws, reqs, bugList] = await Promise.all([
      fetchJsonWithTimeout(fetchImpl, `${normalized}/api/workspace`, timeoutMs),
      fetchJsonWithTimeout(fetchImpl, `${normalized}/api/requirements`, timeoutMs),
      fetchJsonWithTimeout(fetchImpl, `${normalized}/api/bugs`, timeoutMs)
    ]);
    workspace = ws;
    requirements = reqs;
    bugs = bugList;
  } catch (error) {
    throw new Error(`\u65E0\u6CD5\u8FDE\u63A5\u770B\u677F\u670D\u52A1\uFF08${normalized}\uFF09\uFF1A${errorMessage(error)}`);
  }
  const projects = Array.isArray(workspace?.projects) ? workspace.projects : [];
  const requested = typeof projectId === "string" && projectId.trim() ? projectId.trim() : "";
  const known = projects.some((p) => p && String(p.id) === requested);
  const target = known ? requested : projects.length > 0 && typeof projects[0]?.id === "string" ? projects[0].id : requested || null;
  let snapshot = null;
  let snapshotError;
  if (target) {
    try {
      snapshot = await fetchJsonWithTimeout(
        fetchImpl,
        `${normalized}/api/projects/${encodeURIComponent(target)}/snapshot`,
        timeoutMs
      );
    } catch (error) {
      snapshotError = errorMessage(error);
    }
  } else {
    try {
      snapshot = await fetchJsonWithTimeout(fetchImpl, `${normalized}/api/snapshot`, timeoutMs);
    } catch {
    }
  }
  return {
    ok: true,
    base: normalized,
    projectId: target,
    workspace,
    requirements,
    bugs,
    snapshot,
    ...snapshotError ? { snapshotError } : {}
  };
}
function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}
function createPanelRouteHandler(deps = {}) {
  return async (request) => {
    try {
      const url = new URL(request.url);
      const rawBase = url.searchParams.get("base");
      const base = rawBase ? normalizeBoardBase(rawBase) : DEFAULT_BOARD_URL;
      if (!base) {
        return jsonResponse(400, {
          ok: false,
          error: "\u770B\u677F\u5730\u5740\u5FC5\u987B\u662F\u672C\u673A\u56DE\u73AF\u5730\u5740\uFF0C\u4F8B\u5982 http://127.0.0.1:4173"
        });
      }
      const project = url.searchParams.get("project") ?? void 0;
      const payload = await loadPanelPayload(base, project, deps);
      return jsonResponse(200, payload);
    } catch (error) {
      return jsonResponse(502, { ok: false, error: errorMessage(error) });
    }
  };
}
function registerPanelRoute(ctx, deps = {}) {
  const host = ctx;
  if (!host) return false;
  const connection = host.connection ?? (typeof host.get === "function" ? host.get("connection") : void 0);
  const registry = connection?.fetch;
  if (!registry || typeof registry.register !== "function") return false;
  registry.register({
    path: PANEL_ROUTE,
    methods: ["GET"],
    requestBody: "buffered",
    fetch: createPanelRouteHandler(deps)
  });
  return true;
}

// packages/dsh-gatelane/src/host.ts
var name = "dsh-gatelane";
var inject = ["tools"];
function apply(ctx, config = {}) {
  const cli = config.cli ?? process.env.GATELANE_CLI ?? "gatelane";
  const hostCtx = ctx;
  registerTools(hostCtx, defineTool, { cli });
  if (typeof hostCtx.inject === "function") {
    hostCtx.inject(["connection"], (scoped) => {
      registerPanelRoute(scoped);
    });
  } else {
    registerPanelRoute(hostCtx);
  }
}
export {
  apply,
  inject,
  name
};
