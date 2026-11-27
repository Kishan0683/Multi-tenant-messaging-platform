import { describe, expect, it } from 'vitest';
import { decideOutcome } from '../../src/services/status-policy.js';

const last = new Date('2026-10-16T08:30:00.000Z');
const later = '2026-10-16T08:31:00.000Z';

describe('provider transition policy', () => {
  it.each([
    ['QUEUED', 'SENT'],
    ['QUEUED', 'DELIVERED'],
    ['QUEUED', 'READ'],
    ['QUEUED', 'FAILED'],
    ['SENT', 'DELIVERED'],
    ['SENT', 'READ'],
    ['SENT', 'FAILED'],
    ['DELIVERED', 'READ'],
  ])('allows %s → %s', (status, incoming) => {
    expect(
      decideOutcome(status, status === 'QUEUED' ? null : last, incoming, later),
    ).toBe('APPLIED');
  });

  it.each([
    ['DELIVERED', 'SENT'],
    ['DELIVERED', 'FAILED'],
    ['READ', 'DELIVERED'],
    ['READ', 'SENT'],
    ['READ', 'FAILED'],
    ['FAILED', 'SENT'],
    ['FAILED', 'DELIVERED'],
    ['FAILED', 'READ'],
  ])('ignores %s → %s', (status, incoming) => {
    expect(decideOutcome(status, last, incoming, later)).toBe(
      'IGNORED_TRANSITION',
    );
  });

  it('preserves the first effective status at equal event times', () => {
    expect(decideOutcome('SENT', last, 'DELIVERED', last.toISOString())).toBe(
      'IGNORED_EQUAL_TIMESTAMP',
    );
  });

  it('preserves the effective timestamp on repeated status', () => {
    expect(decideOutcome('SENT', last, 'SENT', later)).toBe(
      'IGNORED_SAME_STATUS',
    );
  });

  it('ignores an older event that would otherwise advance status', () => {
    expect(
      decideOutcome('SENT', last, 'READ', '2026-10-16T08:29:00.000Z'),
    ).toBe('IGNORED_OLDER');
  });
});
