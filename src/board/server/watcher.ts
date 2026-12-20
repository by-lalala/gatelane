import fs from 'node:fs';
import path from 'node:path';

export interface DirWatcher {
  close(): void;
  dirs: string[];
}

/** Watch directories (non-recursive per dir; missing dirs are ignored). */
export function watchDirs(dirs: string[], onChange: (dir: string, file: string) => void): DirWatcher {
  const watchers: fs.FSWatcher[] = [];
  const watched: string[] = [];
  for (const dir of dirs) {
    try {
      const w = fs.watch(dir, { persistent: false }, (_event, filename) => {
        onChange(dir, String(filename ?? ''));
      });
      w.on('error', () => {});
      watchers.push(w);
      watched.push(dir);
    } catch {
      // directory does not exist yet; ignore
    }
  }
  return {
    dirs: watched,
    close() {
      for (const w of watchers) {
        try {
          w.close();
        } catch {
          // ignore
        }
      }
    },
  };
}

export function boardWatchDirs(gatelaneDir: string): string[] {
  return [
    'cards',
    'specs',
    'plans',
    'evidence',
    'runtime',
    path.join('runtime', 'agents'),
    path.join('runtime', 'flows'),
    'metrics',
    'flows',
  ].map((d) => path.join(gatelaneDir, d));
}
