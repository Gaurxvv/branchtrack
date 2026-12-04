import { EventTypeSchema } from '@job-tracker/core';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { applicationEvents } from '@/db/schema';
import { requireOwnerSession } from '@/lib/auth';

const AddEventSchema = z.object({
  eventType: EventTypeSchema.default('note'),
  summary: z.string().min(1),
});

/** Appends a manual timeline event to an application. */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const owner = await requireOwnerSession();
  if (!owner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await context.params;
  const body = await req.json().catch(() => null);
  const parsed = AddEventSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const [event] = await db
    .insert(applicationEvents)
    .values({
      applicationId: id,
      eventType: parsed.data.eventType,
      occurredAt: new Date(),
      channel: 'manual',
      summary: parsed.data.summary,
    })
    .returning();

  return NextResponse.json({ event }, { status: 201 });
}
