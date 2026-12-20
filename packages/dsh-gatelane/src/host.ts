import { defineTool } from '@deepseek-ai/dsh-tools';
import { registerTools } from './register';

/** Cordis plugin identity for the DSH loader. */
export const name = 'dsh-gatelane';

/** Host services: the tool registry is required; workingDirectory is looked up optionally. */
export const inject = ['tools'];

/**
 * Thin host adapter: only the DSH SDK import lives here.
 * Tool definitions, CLI spawning and envelope handling are host-agnostic in register.ts.
 */
export function apply(ctx: unknown, config: { cli?: string } = {}): void {
  const cli = config.cli ?? process.env.GATELANE_CLI ?? 'gatelane';
  const hostCtx = ctx as { tools: { register(definition: unknown): void }; get?<T>(name: string): T };
  registerTools(hostCtx, defineTool, { cli });
}
