import pc from 'picocolors';

let colorEnabled = true;

export function setColorEnabled(enabled: boolean): void {
  colorEnabled = enabled;
}

export function colorEnabledNow(): boolean {
  return colorEnabled;
}

export function detectColor(env: NodeJS.ProcessEnv = process.env, isTTY = !!process.stdout.isTTY): boolean {
  if (env.GATELANE_NO_COLOR || env.NO_COLOR || env.CI) return false;
  return isTTY;
}

const wrap = (fn: (s: string) => string) => (s: string) => (colorEnabled ? fn(s) : s);

export const paint = {
  green: wrap(pc.green),
  red: wrap(pc.red),
  yellow: wrap(pc.yellow),
  cyan: wrap(pc.cyan),
  dim: wrap(pc.dim),
  bold: wrap(pc.bold),
  magenta: wrap(pc.magenta),
};

export function logVerbose(enabled: boolean, message: string): void {
  if (enabled) process.stderr.write(paint.dim(`[verbose] ${message}`) + '\n');
}
