import { z } from 'zod';

const identifier = (max) =>
  z
    .string()
    .max(max)
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/);
export const tenantIdSchema = identifier(64);
export const resourceIdSchema = identifier(128);
export const messageParams = z.object({ messageId: resourceIdSchema });
export const conversationParams = z.object({
  conversationId: resourceIdSchema,
});

export const createMessageBody = z.strictObject({
  tenantId: tenantIdSchema,
  conversationId: resourceIdSchema,
  to: z.string().regex(/^\+[1-9][0-9]{1,14}$/),
  text: z
    .string()
    .max(4096)
    .refine(
      (value) =>
        value.trim().length > 0 &&
        !value.includes('\0') &&
        value.isWellFormed(),
    ),
});

const occurredAt = z.iso
  .datetime({ offset: true })
  .refine((value) => !/\.\d{4}/.test(value))
  .transform((value) => new Date(value))
  .refine(
    (value) => value.getUTCFullYear() >= 1 && value.getUTCFullYear() <= 9999,
  )
  .transform((value) => value.toISOString());

export const webhookBody = z.strictObject({
  eventId: resourceIdSchema,
  messageId: resourceIdSchema,
  status: z.enum(['SENT', 'DELIVERED', 'READ', 'FAILED']),
  occurredAt,
});

export const historyQuery = z.strictObject({
  limit: z
    .string()
    .regex(/^(?:[1-9]|[1-9][0-9]|100)$/)
    .transform(Number)
    .optional(),
  cursor: z.string().min(1).max(1024).optional(),
});
