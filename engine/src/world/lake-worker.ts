/**
 * The lake's kernel as the world's worker (the human behind this repository: "there's supposed to be a unified world engine for
 * this, not "stopping and starting" the lake when we're finished, but that's [an agent]'s"). One process for the world's life, spoken to
 * in JSON lines, one request and one answer each, matched by id.
 *
 * The world starts it, and starts it again if it dies; nobody's hand does either. A request the worker doesn't answer in time, or a
 * worker that has gone, is a refusal the caller sees, never a guess: the caller (kinds/lake.ts) keeps the last committed checkpoint
 * and hands it to the next worker, whose `epoch` says it is a new one.
 */
export type Answer = { id: number; ok: boolean; why?: string; [k: string]: unknown };

export class LakeWorker {
  /** Counts the processes started: a caller that loaded epoch n knows a worker of epoch n + 1 hasn't been loaded. */
  epoch = 0;
  private proc: ReturnType<typeof Bun.spawn> | null = null;
  private pending = new Map<number, { resolve(a: Answer): void; timer: ReturnType<typeof setTimeout> }>();
  private next = 1;

  constructor(private readonly command: readonly string[], private readonly o: { timeoutMs?: number; log?(line: string): void; env?: Record<string, string> } = {}) {}

  get alive(): boolean { return !!this.proc && this.proc.exitCode === null; }

  private start(): void {
    this.epoch++;
    const proc = Bun.spawn([...this.command], { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { ...process.env, ...(this.o.env ?? {}) } });
    this.proc = proc;
    const mine = this.epoch;
    void (async () => {                                   // answers, a line each
      const dec = new TextDecoder(); let buf = "";
      for await (const chunk of proc.stdout as ReadableStream<Uint8Array>) {
        buf += dec.decode(chunk, { stream: true });
        for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) {
          const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
          if (!line) continue;
          let a: Answer;
          try { a = JSON.parse(line); } catch { this.o.log?.(`lake worker ${mine}: a line that isn't JSON: ${line.slice(0, 200)}`); continue; }
          const p = this.pending.get(a.id);
          if (p) { clearTimeout(p.timer); this.pending.delete(a.id); p.resolve(a); }
        }
      }
    })();
    void (async () => {                                   // what it says for a person goes to the world's log
      const dec = new TextDecoder();
      for await (const chunk of proc.stderr as ReadableStream<Uint8Array>) this.o.log?.(`lake worker ${mine}: ${dec.decode(chunk).trimEnd()}`);
    })();
    void proc.exited.then((code) => {
      if (this.proc === proc) this.proc = null;
      this.o.log?.(`lake worker ${mine} ended (${code})`);
      for (const [id, p] of this.pending) { clearTimeout(p.timer); p.resolve({ id, ok: false, why: `the lake's worker ended (${code}) before it answered` }); }
      this.pending.clear();
    });
  }

  /** One request; its answer, or a refusal saying why there is none. Starts the worker if there is none. */
  ask(req: Record<string, unknown> & { op: string }): Promise<Answer> {
    if (!this.alive) this.start();
    const id = this.next++, proc = this.proc!;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ id, ok: false, why: `the lake's worker didn't answer ${req.op} in ${this.o.timeoutMs ?? 5000} ms` });
        this.kill();                                      // a worker that has stopped answering is ended, and the next ask starts a new one
      }, this.o.timeoutMs ?? 5000);
      this.pending.set(id, { resolve, timer });
      try { (proc.stdin as import("bun").FileSink).write(JSON.stringify({ ...req, id }) + "\n"); (proc.stdin as import("bun").FileSink).flush(); }
      catch (err) { clearTimeout(timer); this.pending.delete(id); resolve({ id, ok: false, why: `the lake's worker couldn't be written to: ${(err as Error).message}` }); }
    });
  }

  kill(): void { try { this.proc?.kill(); } catch { /* already gone */ } this.proc = null; }
}
