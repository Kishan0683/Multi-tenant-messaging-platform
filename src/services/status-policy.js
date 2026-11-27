const transitions = {
  QUEUED: ['SENT', 'DELIVERED', 'READ', 'FAILED'],
  SENT: ['DELIVERED', 'READ', 'FAILED'],
  DELIVERED: ['READ'],
  READ: [],
  FAILED: [],
};

export function decideOutcome(
  currentStatus,
  lastOccurredAt,
  incomingStatus,
  occurredAt,
) {
  if (currentStatus === incomingStatus) return 'IGNORED_SAME_STATUS';
  if (lastOccurredAt !== null) {
    const delta = Date.parse(occurredAt) - lastOccurredAt.getTime();
    if (delta < 0) return 'IGNORED_OLDER';
    if (delta === 0) return 'IGNORED_EQUAL_TIMESTAMP';
  }
  if (!transitions[currentStatus].includes(incomingStatus))
    return 'IGNORED_TRANSITION';
  return 'APPLIED';
}
