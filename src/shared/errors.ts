export type GatelaneErrorCode =
  | 'USAGE'
  | 'CONFIG'
  | 'NOT_FOUND'
  | 'GIT'
  | 'VALIDATION'
  | 'INTERNAL';

export class GatelaneError extends Error {
  constructor(
    public code: GatelaneErrorCode,
    message: string,
    public hint?: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = 'GatelaneError';
  }
}
