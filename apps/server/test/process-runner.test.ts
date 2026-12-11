import { afterEach, describe, expect, it } from 'vitest';
import {
  ProcessOutputError,
  killAll,
  liveProcessCount,
  spawnBounded,
  type RunningProcess,
} from '../src/adapters/process-runner.js';

const started: RunningProcess[] = [];

function run(code: string, extra: { stdin?: string; maxLineBytes?: number; maxTotalBytes?: number } = {}): RunningProcess {
  const proc = spawnBounded({
    file: process.execPath,
    args: ['-e', code],
    cwd: process.cwd(),
    env: process.env,
    maxLineBytes: extra.maxLineBytes ?? 1024 * 1024,
    maxTotalBytes: extra.maxTotalBytes ?? 4 * 1024 * 1024,
    ...(extra.stdin !== undefined ? { stdin: extra.stdin } : {}),
  });
  started.push(proc);
  return proc;
}

async function collect(proc: RunningProcess): Promise<string[]> {
  const lines: string[] = [];
  for await (const line of proc.lines) lines.push(line);
  return lines;
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function waitGone(pids: number[], ms = 5000): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (pids.every((pid) => !alive(pid))) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return pids.every((pid) => !alive(pid));
}

afterEach(async () => {
  await Promise.all(started.splice(0).map((proc) => proc.kill()));
});

describe('spawnBounded', () => {
  it('reports a spawn failure through spawnError and ends cleanly', async () => {
    const proc = spawnBounded({
      file: process.platform === 'win32' ? 'C:\\no-such-dir\\nothing.exe' : '/no-such-dir/nothing',
      args: [],
      cwd: process.cwd(),
      env: process.env,
      maxLineBytes: 1024,
      maxTotalBytes: 4096,
    });
    const error = await proc.spawnError;
    expect(error).toBeInstanceOf(Error);
    expect((error as NodeJS.ErrnoException).code).toBe('ENOENT');
    expect(await collect(proc)).toEqual([]);
    expect(await proc.exit).toEqual({ code: null, signal: null });
    await proc.kill(); // still safe
    expect(liveProcessCount()).toBe(0);
  });

  it('reports null spawnError and the exit code for a normal run', async () => {
    const proc = run('console.log("hi"); process.exitCode = 3');
    expect(await proc.spawnError).toBeNull();
    expect(await collect(proc)).toEqual(['hi']);
    expect(await proc.exit).toEqual({ code: 3, signal: null });
    expect(liveProcessCount()).toBe(0);
  });

  it('splits on newlines, strips CR, keeps a final unterminated line, and rejoins split multibyte characters', async () => {
    const proc = run(`
      const text = 'h\\u00e9llo \\u65e5\\u672c \\ud83d\\ude00\\r\\nsecond\\n\\nlast without newline';
      const bytes = Buffer.from(text, 'utf8');
      let at = 0;
      const timer = setInterval(() => {
        process.stdout.write(bytes.subarray(at, at + 1));
        if (++at >= bytes.length) clearInterval(timer);
      }, 0);
    `);
    expect(await collect(proc)).toEqual(['h\u00e9llo \u65e5\u672c \ud83d\ude00', 'second', '', 'last without newline']);
  });

  it('writes stdin as UTF-8 and ends it', async () => {
    const proc = run(
      `let s=''; process.stdin.setEncoding('utf8'); process.stdin.on('data',c=>s+=c); process.stdin.on('end',()=>console.log(JSON.stringify(s)));`,
      { stdin: 'quote " newline\n --flag \u65e5\u672c \ud83d\ude00\n' },
    );
    const [line] = await collect(proc);
    expect(JSON.parse(line ?? '""')).toBe('quote " newline\n --flag \u65e5\u672c \ud83d\ude00\n');
  });

  it('ignores EPIPE when the child exits without reading stdin', async () => {
    const proc = run('process.exit(0)', { stdin: 'x'.repeat(8 * 1024 * 1024) });
    expect(await collect(proc)).toEqual([]);
    expect((await proc.exit).code).toBe(0);
  });

  it('drains stderr, counting bytes and keeping nothing', async () => {
    const proc = run(`process.stderr.write('e'.repeat(300000)); console.log('out');`);
    expect(await collect(proc)).toEqual(['out']);
    await proc.exit;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(proc.stderrBytes()).toBe(300000);
  });

  it('ends the stream with ProcessOutputError when one line is too long, and kills the child', async () => {
    const proc = run(`process.stdout.write('a'.repeat(5000)); setInterval(()=>{},1000);`, { maxLineBytes: 100 });
    const error = await collect(proc).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProcessOutputError);
    expect((error as ProcessOutputError).reason).toBe('line_too_long');
    await proc.exit;
  });

  it('counts the line limit in bytes, not characters', async () => {
    // 60 characters of 3 bytes each = 180 bytes
    const proc = run(`console.log('\\u65e5'.repeat(60));`, { maxLineBytes: 100 });
    const error = await collect(proc).catch((e: unknown) => e);
    expect((error as ProcessOutputError).reason).toBe('line_too_long');
  });

  it('ends the stream with ProcessOutputError when total output is too big', async () => {
    const proc = run(`const t=setInterval(()=>console.log('x'.repeat(50)),1); setTimeout(()=>clearInterval(t),5000);`, {
      maxTotalBytes: 2000,
    });
    const error = await collect(proc).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProcessOutputError);
    expect((error as ProcessOutputError).reason).toBe('total_too_long');
    await proc.exit;
  });

  it('kill is idempotent and returns the same settled promise', async () => {
    const proc = run('setInterval(()=>{},1000)');
    await proc.spawnError;
    expect(liveProcessCount()).toBe(1);
    const first = proc.kill();
    const second = proc.kill();
    expect(second).toBe(first);
    await first;
    await proc.kill();
    const exit = await proc.exit;
    expect(exit.code !== 0 || exit.signal !== null).toBe(true);
    expect(liveProcessCount()).toBe(0);
    expect(proc.pid !== undefined && alive(proc.pid)).toBe(false);
  });

  it('kill drops lines that were already buffered', async () => {
    const proc = run(`for (let i = 0; i < 50000; i++) console.log('line ' + i); setInterval(()=>{},1000);`);
    const iterator = proc.lines[Symbol.asyncIterator]();
    expect((await iterator.next()).done).toBe(false);
    await proc.kill();
    expect(await iterator.next()).toEqual({ value: undefined, done: true });
  });

  it('kill terminates the whole process tree (grandchild)', async () => {
    const proc = run(`
      const { spawn } = require('node:child_process');
      const g = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
      console.log(JSON.stringify({ child: process.pid, grandchild: g.pid }));
      setInterval(()=>{},1000);
    `);
    const iterator = proc.lines[Symbol.asyncIterator]();
    const first = await iterator.next();
    const pids = JSON.parse(String(first.value)) as { child: number; grandchild: number };
    expect(alive(pids.child)).toBe(true);
    expect(alive(pids.grandchild)).toBe(true);
    await proc.kill();
    expect(await waitGone([pids.child, pids.grandchild])).toBe(true);
  });

  it('killAll kills every live child', async () => {
    const a = run('setInterval(()=>{},1000)');
    const b = run('setInterval(()=>{},1000)');
    await Promise.all([a.spawnError, b.spawnError]);
    expect(liveProcessCount()).toBe(2);
    await killAll();
    const pids = [a.pid, b.pid].filter((pid): pid is number => pid !== undefined);
    expect(await waitGone(pids)).toBe(true);
    await Promise.all([a.exit, b.exit]);
    expect(liveProcessCount()).toBe(0);
  });
});
