import type { GatelaneErrorCode } from './errors';

export const ExitCode = {
  OK: 0,
  FAIL: 1,
  USAGE: 2,
  INTERNAL: 3,
} as const;

export function exitCodeForError(code: GatelaneErrorCode): number {
  switch (code) {
    case 'USAGE':
    case 'CONFIG':
    case 'NOT_FOUND':
    case 'GIT':
      return ExitCode.USAGE;
    case 'VALIDATION':
      return ExitCode.FAIL;
    default:
      return ExitCode.INTERNAL;
  }
}
