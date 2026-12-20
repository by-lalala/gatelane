import type { ServerResponse } from 'node:http';

export class SseHub {
  private clients = new Set<ServerResponse>();

  add(res: ServerResponse, initialPayload: unknown): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.write(`event: snapshot\ndata: ${JSON.stringify(initialPayload)}\n\n`);
    this.clients.add(res);
    res.on('close', () => {
      this.clients.delete(res);
    });
  }

  broadcast(snapshot: unknown): void {
    const payload = `event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`;
    for (const res of [...this.clients]) {
      try {
        res.write(payload);
      } catch {
        this.clients.delete(res);
      }
    }
  }

  count(): number {
    return this.clients.size;
  }

  closeAll(): void {
    for (const res of [...this.clients]) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }
}
