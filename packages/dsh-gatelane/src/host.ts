import { defineTool } from '@deepseek-ai/dsh-tools';
import { registerTools } from './register';
import { registerPanelRoute } from './panel';

/** Cordis plugin identity for the DSH loader. */
export const name = 'dsh-gatelane';

/** Host services: the tool registry is required; workingDirectory / connection are looked up optionally. */
export const inject = ['tools'];

interface HostContext {
  tools: { register(definition: unknown): void };
  get?<T>(name: string): T;
  connection?: unknown;
  inject?(deps: string[], callback: (ctx: HostContext) => void): void;
}

/**
 * Thin host adapter: only the DSH SDK import lives here.
 * Tool definitions, CLI spawning and envelope handling are host-agnostic in register.ts.
 * The panel route is registered when the DSH connection service is available, so the
 * native client panel can read the loopback GateLane board without CORS.
 */
export function apply(ctx: unknown, config: { cli?: string } = {}): void {
  const cli = config.cli ?? process.env.GATELANE_CLI ?? 'gatelane';
  const hostCtx = ctx as HostContext;
  registerTools(hostCtx, defineTool, { cli });
  if (typeof hostCtx.inject === 'function') {
    hostCtx.inject(['connection'], (scoped) => {
      registerPanelRoute(scoped);
    });
  } else {
    registerPanelRoute(hostCtx);
  }
}
