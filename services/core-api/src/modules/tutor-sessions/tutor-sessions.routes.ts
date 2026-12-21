import { type FastifyInstance } from "fastify";
import { z } from "zod";
import { and, asc, desc, eq, or } from "drizzle-orm";
import { db } from "../../db";
import { authenticate } from "../../common/auth";
import {
  answerFlags,
  studySpaces,
  tutorMessages,
  tutorSessions,
} from "../../db/schema";

const sessionIdParamJsonSchema = {
  type: "object",
  required: ["id"],
  properties: {
    id: { type: "string", format: "uuid" },
  },
};

const messageIdParamJsonSchema = {
  type: "object",
  required: ["messageId"],
  properties: {
    messageId: { type: "string", format: "uuid" },
  },
};

const tutorModeValues = [
  "SOCRATIC",
  "FEYNMAN_TEACH_BACK",
  "CONCEPT_DEEP_DIVE",
  "EXAM_DRILL",
] as const;

const createSessionJsonSchema = {
  type: "object",
  required: ["spaceId"],
  properties: {
    spaceId: { type: "string", format: "uuid" },
    mode: { type: "string", enum: [...tutorModeValues], default: "SOCRATIC" },
    title: { type: "string", minLength: 2, maxLength: 160 },
  },
};

const updateSessionJsonSchema = {
  type: "object",
  properties: {
    mode: { type: "string", enum: [...tutorModeValues] },
    title: { type: "string", minLength: 2, maxLength: 160 },
  },
};

const sendMessageJsonSchema = {
  type: "object",
  required: ["content"],
  properties: {
    content: { type: "string", minLength: 1, maxLength: 8000 },
    interruptedMessageId: { type: "string", format: "uuid" },
    spokenProgress: { type: "string", maxLength: 2000 },
  },
};

const summarizeSessionJsonSchema = {
  type: "object",
  properties: {
    messages: {
      type: "array",
      items: {
        type: "object",
        required: ["role", "content"],
        properties: {
          role: { type: "string", enum: ["user", "assistant"] },
          content: { type: "string", minLength: 1 },
        },
      },
    },
  },
};

const flagMessageJsonSchema = {
  type: "object",
  properties: {
    reason: { type: "string", minLength: 2, maxLength: 1000 },
  },
};

const tutorModeSchema = z.enum(tutorModeValues);

const summarizeSessionSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1),
      }),
    )
    .optional(),
});

interface AiTutorCitation {
  index?: number;
  chunk_id: string;
  source_id: string;
  similarity: number;
  metadata?: Record<string, unknown>;
}

interface AiTutorTurnResponse {
  session_id?: string | null;
  mode?: string;
  reply: string;
  citations?: AiTutorCitation[];
  retrievedChunks?: string[];
  modelUsed?: string | null;
  wasCached?: boolean;
  usage?: {
    provider?: string;
    model?: string;
    input_tokens?: number;
    output_tokens?: number;
  };
}

interface AiTutorSummarizeResponse {
  session_id?: string | null;
  summary: string;
  message_count?: number;
  usage?: {
    provider?: string;
    model?: string;
    input_tokens?: number;
    output_tokens?: number;
  };
}

const createSessionSchema = z.object({
  spaceId: z.string().uuid(),
  mode: tutorModeSchema.default("SOCRATIC"),
  title: z.string().trim().min(2).max(160).optional(),
});

const updateSessionSchema = z
  .object({
    mode: tutorModeSchema.optional(),
    title: z.string().trim().min(2).max(160).optional(),
  })
  .refine((data) => data.mode !== undefined || data.title !== undefined, {
    message: "Provide at least one field to update (mode or title)",
  });

const sendMessageSchema = z.object({
  content: z.string().trim().min(1).max(8000),
  interruptedMessageId: z.string().uuid().optional(),
  spokenProgress: z.string().trim().max(2000).optional(),
});

const flagMessageSchema = z.object({
  reason: z.string().trim().min(2).max(1000).optional(),
});

function userId(request: Parameters<typeof authenticate>[0]): string {
  return (request.user as { sub: string }).sub;
}

async function generateTutorReply(params: {
  sessionId: string;
  spaceId: string;
  ownerId: string;
  mode: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  userMessage: string;
  interruptedMessageId?: string;
  spokenProgress?: string;
}): Promise<AiTutorTurnResponse> {
  const aiTutorUrl = process.env["AI_TUTOR_URL"]?.trim();

  if (aiTutorUrl) {
    const response = await fetch(`${aiTutorUrl.replace(/\/+$/, "")}/v1/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        space_id: params.spaceId,
        owner_id: params.ownerId,
        session_id: params.sessionId,
        mode: params.mode,
        message: params.userMessage,
        history: params.history,
        ...(params.interruptedMessageId !== undefined
          ? { interrupted_message_id: params.interruptedMessageId }
          : {}),
        ...(params.spokenProgress !== undefined
          ? { spoken_progress: params.spokenProgress }
          : {}),
      }),
    });

    if (!response.ok) {
      const detail = await response.text();
      throw new Error(
        `ai-tutor /v1/chat responded with status ${response.status}: ${detail}`,
      );
    }

    const data = (await response.json()) as AiTutorTurnResponse;
    return {
      ...data,
      retrievedChunks:
        data.retrievedChunks ??
        (data.citations ?? []).map((citation) => citation.chunk_id),
      modelUsed: data.modelUsed ?? data.usage?.model ?? null,
      wasCached: data.wasCached ?? false,
    };
  }

  const interruptionNote = params.spokenProgress
    ? ` (picking up right after: "${params.spokenProgress.slice(0, 120)}")`
    : "";

  return {
    reply: `[${params.mode} stub]${interruptionNote} Let's break down "${params.userMessage}" together. What part of this idea feels clearest to you right now, and where do you want to zoom in?`,
    citations: [],
    retrievedChunks: [],
    modelUsed: "stub-discussion-v1",
    wasCached: false,
  };
}

async function generateSessionSummary(params: {
  sessionId: string;
  spaceId: string;
  ownerId: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
}): Promise<AiTutorSummarizeResponse> {
  const aiTutorUrl = process.env["AI_TUTOR_URL"]?.trim();

  if (aiTutorUrl) {
    const response = await fetch(
      `${aiTutorUrl.replace(/\/+$/, "")}/v1/summarize`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          space_id: params.spaceId,
          owner_id: params.ownerId,
          session_id: params.sessionId,
          messages: params.messages,
        }),
      },
    );

    if (!response.ok) {
      const detail = await response.text();
      throw new Error(
        `ai-tutor /v1/summarize responded with status ${response.status}: ${detail}`,
      );
    }

    return (await response.json()) as AiTutorSummarizeResponse;
  }

  return {
    session_id: params.sessionId,
    summary: `Stub summary for ${params.messages.length} messages in session ${params.sessionId}.`,
    message_count: params.messages.length,
  };
}

export async function tutorSessionRoutes(app: FastifyInstance) {
  app.post(
    "/",
    { preHandler: [authenticate], schema: { body: createSessionJsonSchema } },
    async (request, reply) => {
      const parsed = createSessionSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Validation failed",
          details: z.flattenError(parsed.error),
        });
      }

      const ownerId = userId(request);
      const { spaceId, mode, title } = parsed.data;

      try {
        const [space] = await db
          .select({ id: studySpaces.id, title: studySpaces.title })
          .from(studySpaces)
          .where(
            and(
              eq(studySpaces.id, spaceId),
              or(
                eq(studySpaces.ownerId, ownerId),
                eq(studySpaces.visibility, "PUBLIC"),
              ),
            ),
          )
          .limit(1);

        if (!space) {
          return reply.status(404).send({ error: "Study space not found" });
        }

        const [session] = await db
          .insert(tutorSessions)
          .values({
            userId: ownerId,
            spaceId: space.id,
            mode,
            title: title ?? `${space.title} — ${mode.replaceAll("_", " ")}`,
          })
          .returning();

        return reply.status(201).send({ session });
      } catch (err) {
        request.log.error(err);
        return reply
          .status(500)
          .send({ error: "Failed to create tutor session" });
      }
    },
  );

  app.get("/", { preHandler: [authenticate] }, async (request) => {
    const ownerId = userId(request);
    const sessions = await db
      .select()
      .from(tutorSessions)
      .where(eq(tutorSessions.userId, ownerId))
      .orderBy(desc(tutorSessions.createdAt));

    return { sessions };
  });

  app.get(
    "/:id",
    {
      preHandler: [authenticate],
      schema: { params: sessionIdParamJsonSchema },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const ownerId = userId(request);

      const [session] = await db
        .select()
        .from(tutorSessions)
        .where(and(eq(tutorSessions.id, id), eq(tutorSessions.userId, ownerId)))
        .limit(1);

      if (!session) {
        return reply.status(404).send({ error: "Tutor session not found" });
      }

      const messages = await db
        .select()
        .from(tutorMessages)
        .where(eq(tutorMessages.sessionId, session.id))
        .orderBy(asc(tutorMessages.createdAt));

      return { session, messages };
    },
  );

  app.patch(
    "/:id",
    {
      preHandler: [authenticate],
      schema: {
        params: sessionIdParamJsonSchema,
        body: updateSessionJsonSchema,
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = updateSessionSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Validation failed",
          details: z.flattenError(parsed.error),
        });
      }

      const ownerId = userId(request);
      const updates: Partial<typeof tutorSessions.$inferInsert> = {};
      if (parsed.data.mode !== undefined) updates.mode = parsed.data.mode;
      if (parsed.data.title !== undefined) updates.title = parsed.data.title;

      try {
        const [updated] = await db
          .update(tutorSessions)
          .set(updates)
          .where(
            and(eq(tutorSessions.id, id), eq(tutorSessions.userId, ownerId)),
          )
          .returning();

        if (!updated) {
          return reply.status(404).send({ error: "Tutor session not found" });
        }

        return { session: updated };
      } catch (err) {
        request.log.error(err);
        return reply
          .status(500)
          .send({ error: "Failed to update tutor session" });
      }
    },
  );

  app.post(
    "/:id/messages",
    {
      preHandler: [authenticate],
      schema: { params: sessionIdParamJsonSchema, body: sendMessageJsonSchema },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = sendMessageSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Validation failed",
          details: z.flattenError(parsed.error),
        });
      }

      const ownerId = userId(request);
      const [session] = await db
        .select()
        .from(tutorSessions)
        .where(and(eq(tutorSessions.id, id), eq(tutorSessions.userId, ownerId)))
        .limit(1);

      if (!session) {
        return reply.status(404).send({ error: "Tutor session not found" });
      }

      try {
        const recentMessages = await db
          .select({
            sender: tutorMessages.sender,
            content: tutorMessages.content,
          })
          .from(tutorMessages)
          .where(eq(tutorMessages.sessionId, session.id))
          .orderBy(asc(tutorMessages.createdAt));

        const history = recentMessages.slice(-16).map((row) => ({
          role:
            row.sender === "USER" ? ("user" as const) : ("assistant" as const),
          content: row.content,
        }));

        const [userMsg] = await db
          .insert(tutorMessages)
          .values({
            sessionId: session.id,
            sender: "USER",
            content: parsed.data.content,
            retrievedChunks: [],
            wasCached: false,
          })
          .returning();

        const aiResult = await generateTutorReply({
          sessionId: session.id,
          spaceId: session.spaceId,
          ownerId: session.userId,
          mode: session.mode,
          history,
          userMessage: parsed.data.content,
          ...(parsed.data.interruptedMessageId !== undefined
            ? { interruptedMessageId: parsed.data.interruptedMessageId }
            : {}),
          ...(parsed.data.spokenProgress !== undefined
            ? { spokenProgress: parsed.data.spokenProgress }
            : {}),
        });

        const [aiMsg] = await db
          .insert(tutorMessages)
          .values({
            sessionId: session.id,
            sender: "AI",
            content: aiResult.reply,
            retrievedChunks: aiResult.retrievedChunks ?? [],
            modelUsed: aiResult.modelUsed ?? null,
            wasCached: aiResult.wasCached ?? false,
          })
          .returning();

        return reply.status(201).send({
          userMessage: userMsg,
          assistantMessage: aiMsg,
          citations: aiResult.citations ?? [],
        });
      } catch (err) {
        request.log.error(err);
        return reply.status(500).send({ error: "Failed to process message" });
      }
    },
  );

  app.post(
    "/:id/summarize",
    {
      preHandler: [authenticate],
      schema: {
        params: sessionIdParamJsonSchema,
        body: summarizeSessionJsonSchema,
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = summarizeSessionSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Validation failed",
          details: z.flattenError(parsed.error),
        });
      }

      const ownerId = userId(request);
      const [session] = await db
        .select()
        .from(tutorSessions)
        .where(and(eq(tutorSessions.id, id), eq(tutorSessions.userId, ownerId)))
        .limit(1);

      if (!session) {
        return reply.status(404).send({ error: "Tutor session not found" });
      }

      try {
        let transcript = parsed.data.messages;
        if (!transcript || transcript.length === 0) {
          const rows = await db
            .select({
              sender: tutorMessages.sender,
              content: tutorMessages.content,
            })
            .from(tutorMessages)
            .where(eq(tutorMessages.sessionId, session.id))
            .orderBy(asc(tutorMessages.createdAt));

          transcript = rows.map((row) => ({
            role:
              row.sender === "USER"
                ? ("user" as const)
                : ("assistant" as const),
            content: row.content,
          }));
        }

        if (transcript.length === 0) {
          return reply
            .status(400)
            .send({ error: "No messages available to summarize" });
        }

        const result = await generateSessionSummary({
          sessionId: session.id,
          spaceId: session.spaceId,
          ownerId: session.userId,
          messages: transcript,
        });

        return {
          sessionId: session.id,
          summary: result.summary,
          messageCount: result.message_count ?? transcript.length,
        };
      } catch (err) {
        request.log.error(err);
        return reply
          .status(500)
          .send({ error: "Failed to summarize tutor session" });
      }
    },
  );

  app.post(
    "/messages/:messageId/flag",
    {
      preHandler: [authenticate],
      schema: {
        params: messageIdParamJsonSchema,
        body: flagMessageJsonSchema,
      },
    },
    async (request, reply) => {
      const { messageId } = request.params as { messageId: string };
      const parsed = flagMessageSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Validation failed",
          details: z.flattenError(parsed.error),
        });
      }

      const ownerId = userId(request);

      try {
        const [msg] = await db
          .select({
            id: tutorMessages.id,
            sessionUserId: tutorSessions.userId,
          })
          .from(tutorMessages)
          .innerJoin(
            tutorSessions,
            eq(tutorMessages.sessionId, tutorSessions.id),
          )
          .where(eq(tutorMessages.id, messageId))
          .limit(1);

        if (!msg || msg.sessionUserId !== ownerId) {
          return reply.status(404).send({ error: "Message not found" });
        }

        const [flag] = await db
          .insert(answerFlags)
          .values({
            messageId: msg.id,
            flaggedBy: ownerId,
            reason: parsed.data.reason ?? null,
            status: "PENDING",
          })
          .returning();

        return reply.status(201).send({ flag });
      } catch (err) {
        request.log.error(err);
        return reply.status(500).send({ error: "Failed to flag message" });
      }
    },
  );
}
