// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { installLifecycle } from './lifecycle';

function targets() {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  return { win, doc };
}

describe('installLifecycle', () => {
  it('flushes with keepalive on pagehide', () => {
    const t = targets();
    const flush = vi.fn(async () => {});
    installLifecycle({ flush }, t);
    t.win.dispatchEvent(new Event('pagehide'));
    expect(flush).toHaveBeenCalledWith({ keepalive: true });
  });

  it('flushes with keepalive when the tab becomes hidden, not when visible', () => {
    const t = targets();
    const flush = vi.fn(async () => {});
    installLifecycle({ flush }, t);
    t.doc.dispatchEvent(new Event('visibilitychange'));
    expect(flush).not.toHaveBeenCalled();
    t.doc.visibilityState = 'hidden';
    t.doc.dispatchEvent(new Event('visibilitychange'));
    expect(flush).toHaveBeenCalledWith({ keepalive: true });
  });

  it('uninstall removes both listeners', () => {
    const t = targets();
    const flush = vi.fn(async () => {});
    const uninstall = installLifecycle({ flush }, t);
    uninstall();
    t.doc.visibilityState = 'hidden';
    t.win.dispatchEvent(new Event('pagehide'));
    t.doc.dispatchEvent(new Event('visibilitychange'));
    expect(flush).not.toHaveBeenCalled();
  });
});
