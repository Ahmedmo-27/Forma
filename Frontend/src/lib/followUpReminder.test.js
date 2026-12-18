import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextReminder } from './followUpReminder';

const NOW = Date.parse('2026-12-17T09:00:00Z');
const reminder = (over = {}) => ({ _id: 'r1', type: 'lead_followups_due', read: false, createdAt: '2026-12-17T08:00:00Z', ...over });

afterEach(() => vi.unstubAllGlobals());

describe('nextReminder', () => {
  it('shows the newest unread reminder once', () => {
    const store = new Map();
    vi.stubGlobal('localStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) });
    const list = [{ _id: 'x', type: 'task_assigned' }, reminder()];
    expect(nextReminder(list, NOW)?._id).toBe('r1');
    expect(nextReminder(list, NOW)).toBeNull();
    expect(nextReminder([reminder({ _id: 'r2' }), ...list], NOW)?._id).toBe('r2');
  });

  it('skips read and old reminders', () => {
    expect(nextReminder([reminder({ read: true })], NOW)).toBeNull();
    expect(nextReminder([reminder({ createdAt: '2026-12-16T08:00:00Z' })], NOW)).toBeNull();
    expect(nextReminder([], NOW)).toBeNull();
  });
});
