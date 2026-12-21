import { type FastifyInstance } from "fastify";
import { z } from "zod";
import { and, asc, eq, lte, or, sql } from "drizzle-orm";
import { db } from "../../db";
import { authenticate } from "../../common/auth";
import {
  recallCards,
  studySources,
  studySpaces,
  topicMastery,
  topics,
  tutorMessages,
  tutorSessions,
} from "../../db/schema";

const cardIdParamJsonSchema = {
  type: "object",
  required: ["id"],
  properties: {
    id: { type: "string", format: "uuid" },
  },
};

const createCardsJsonSchema = {
  type: "object",
  required: ["spaceId", "cards"],
  properties: {
    spaceId: { type: "string", format: "uuid" },
    cards: {
      type: "array",
      minItems: 1,
      maxItems: 50,
      items: {
        type: "object",
        required: ["frontPrompt", "backAnswer"],
        properties: {
          frontPrompt: { type: "string", minLength: 2, maxLength: 2000 },
          backAnswer: { type: "string", minLength: 1, maxLength: 4000 },
          topicId: { type: "string", format: "uuid" },
          sourceId: { type: "string", format: "uuid" },
        },
      },
    },
  },
};

const dueQueryJsonSchema = {
  type: "object",
  properties: {
    spaceId: { type: "string", format: "uuid" },
    topicId: { type: "string", format: "uuid" },
    limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
  },
};

const reviewCardJsonSchema = {
  type: "object",
  required: ["quality"],
  properties: {
    quality: { type: "integer", minimum: 0, maximum: 5 },
  },
};

const generateFromSessionJsonSchema = {
  type: "object",
  required: ["sessionId"],
  properties: {
    sessionId: { type: "string", format: "uuid" },
    topicId: { type: "string", format: "uuid" },
    sourceId: { type: "string", format: "uuid" },
    count: { type: "integer", minimum: 1, maximum: 20, default: 5 },
  },
};

const generateFromSourceJsonSchema = {
  type: "object",
  required: ["sourceId"],
  properties: {
    sourceId: { type: "string", format: "uuid" },
    topicId: { type: "string", format: "uuid" },
    count: { type: "integer", minimum: 1, maximum: 20, default: 5 },
  },
};

const cardInputSchema = z.object({
  frontPrompt: z.string().trim().min(2).max(2000),
  backAnswer: z.string().trim().min(1).max(4000),
  topicId: z.uuid().optional(),
  sourceId: z.uuid().optional(),
});

const createCardsSchema = z.object({
  spaceId: z.uuid(),
  cards: z.array(cardInputSchema).min(1).max(50),
});

const dueQuerySchema = z.object({
  spaceId: z.uuid().optional(),
  topicId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// SM-2 quality scale: 0 = complete blackout, 3 = recalled with effort, 5 = effortless
const reviewCardSchema = z.object({
  quality: z.number().int().min(0).max(5),
});

const generateFromSessionSchema = z.object({
  sessionId: z.uuid(),
  topicId: z.uuid().optional(),
  sourceId: z.uuid().optional(),
  count: z.number().int().min(1).max(20).default(5),
});

const generateFromSourceSchema = z.object({
  sourceId: z.uuid(),
  topicId: z.uuid().optional(),
  count: z.number().int().min(1).max(20).default(5),
});

interface GeneratedFlashcardItem {
  front_prompt: string;
  back_answer: string;
}

interface AiTutorFlashcardsResponse {
  cards?: GeneratedFlashcardItem[];
}

function userId(request: Parameters<typeof authenticate>[0]): string {
  return (request.user as { sub: string }).sub;
}

function calculateSm2(
  quality: number,
  currentEase: number,
  currentInterval: number,
  currentRepetitions: number,
) {
  let repetitions = currentRepetitions;
  let intervalDays = currentInterval;

  if (quality < 3) {
    repetitions = 0;
    intervalDays = 1;
  } else {
    if (repetitions === 0) {
      intervalDays = 1;
    } else if (repetitions === 1) {
      intervalDays = 6;
    } else {
      intervalDays = Math.round(currentInterval * currentEase);
    }
    repetitions += 1;
  }

  const nextEase = Math.max(
    1.3,
    currentEase + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)),
  );

  const nextReviewAt = new Date(
    Date.now() + intervalDays * 24 * 60 * 60 * 1000,
  );

  return {
    easeFactor: Number(nextEase.toFixed(4)),
    intervalDays,
    repetitions,
    nextReviewAt,
  };
}

async function generateCardsWithAiTutor(params: {
  spaceId: string;
  ownerId: string;
  contextTitle: string;
  contextText: string;
  count: number;
}): Promise<Array<{ frontPrompt: string; backAnswer: string }>> {
  const aiTutorUrl = process.env["AI_TUTOR_URL"]?.trim();

  if (aiTutorUrl) {
    const response = await fetch(
      `${aiTutorUrl.replace(/\/+$/, "")}/v1/flashcards/generate`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          space_id: params.spaceId,
          owner_id: params.ownerId,
          title: params.contextTitle,
          content: params.contextText,
          count: params.count,
        }),
      },
    );

    if (!response.ok) {
      const detail = await response.text();
      throw new Error(
        `ai-tutor /v1/flashcards/generate responded with status ${response.status}: ${detail}`,
      );
    }

    const data = (await response.json()) as AiTutorFlashcardsResponse;
    const normalized = (data.cards ?? [])
      .map((item) => ({
        frontPrompt: item.front_prompt?.trim() ?? "",
        backAnswer: item.back_answer?.trim() ?? "",
      }))
      .filter(
        (item) => item.frontPrompt.length >= 2 && item.backAnswer.length >= 1,
      );

    if (normalized.length > 0) {
      return normalized.slice(0, params.count);
    }
  }

  // Fallback when AI_TUTOR_URL is unset or returns empty
  const sentences = params.contextText
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 15)
    .slice(0, params.count);

  if (sentences.length === 0) {
    return [
      {
        frontPrompt: `Summarize the core idea from "${params.contextTitle}".`,
        backAnswer: params.contextText.slice(0, 1000) || params.contextTitle,
      },
    ];
  }

  return sentences.map((sentence, idx) => ({
    frontPrompt: `Key recall question #${idx + 1} on ${params.contextTitle}: What is explained here?`,
    backAnswer: sentence.slice(0, 2000),
  }));
}

async function validateSpaceRefs(params: {
  spaceId: string | undefined;
  topicId?: string | undefined;
  sourceId?: string | undefined;
}): Promise<string | null> {
  if (params.topicId) {
    if (!params.spaceId) {
      return `topicId ${params.topicId} does not belong to this study space`;
    }
    const [topic] = await db
      .select({ id: topics.id })
      .from(topics)
      .where(
        and(eq(topics.id, params.topicId), eq(topics.spaceId, params.spaceId)),
      )
      .limit(1);
    if (!topic) {
      return `topicId ${params.topicId} does not belong to this study space`;
    }
  }

  if (params.sourceId) {
    if (!params.spaceId) {
      return `sourceId ${params.sourceId} does not belong to this study space`;
    }
    const [source] = await db
      .select({ id: studySources.id })
      .from(studySources)
      .where(
        and(
          eq(studySources.id, params.sourceId),
          eq(studySources.spaceId, params.spaceId),
        ),
      )
      .limit(1);
    if (!source) {
      return `sourceId ${params.sourceId} does not belong to this study space`;
    }
  }

  return null;
}

export async function recallCardRoutes(app: FastifyInstance) {
  // POST /api/v1/recall-cards (supports single or batch creation)
  app.post(
    "/",
    { preHandler: [authenticate], schema: { body: createCardsJsonSchema } },
    async (request, reply) => {
      const parsed = createCardsSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Validation failed",
          details: z.flattenError(parsed.error),
        });
      }

      const ownerId = userId(request);
      const { spaceId, cards } = parsed.data;

      try {
        const [space] = await db
          .select({ id: studySpaces.id })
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

        const uniqueTopicIds = [
          ...new Set(cards.map((c) => c.topicId).filter(Boolean)),
        ] as string[];
        const uniqueSourceIds = [
          ...new Set(cards.map((c) => c.sourceId).filter(Boolean)),
        ] as string[];

        for (const topicId of uniqueTopicIds) {
          const errMsg = await validateSpaceRefs({
            spaceId: space.id,
            topicId,
          });
          if (errMsg) {
            return reply.status(400).send({ error: errMsg });
          }
        }

        for (const sourceId of uniqueSourceIds) {
          const errMsg = await validateSpaceRefs({
            spaceId: space.id,
            sourceId,
          });
          if (errMsg) {
            return reply.status(400).send({ error: errMsg });
          }
        }

        const inserted = await db
          .insert(recallCards)
          .values(
            cards.map((card) => ({
              userId: ownerId,
              spaceId: space.id,
              topicId: card.topicId ?? null,
              sourceId: card.sourceId ?? null,
              frontPrompt: card.frontPrompt,
              backAnswer: card.backAnswer,
            })),
          )
          .returning();

        return reply.status(201).send({ cards: inserted });
      } catch (err) {
        request.log.error(err);
        return reply
          .status(500)
          .send({ error: "Failed to create recall cards" });
      }
    },
  );

  // POST /api/v1/recall-cards/generate-from-session
  app.post(
    "/generate-from-session",
    {
      preHandler: [authenticate],
      schema: { body: generateFromSessionJsonSchema },
    },
    async (request, reply) => {
      const parsed = generateFromSessionSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Validation failed",
          details: z.flattenError(parsed.error),
        });
      }

      const ownerId = userId(request);
      const { sessionId, topicId, sourceId, count } = parsed.data;

      try {
        const [session] = await db
          .select()
          .from(tutorSessions)
          .where(
            and(
              eq(tutorSessions.id, sessionId),
              eq(tutorSessions.userId, ownerId),
            ),
          )
          .limit(1);

        if (!session) {
          return reply.status(404).send({ error: "Tutor session not found" });
        }

        const refError = await validateSpaceRefs({
          spaceId: session.spaceId,
          topicId,
          sourceId,
        });
        if (refError) {
          return reply.status(400).send({ error: refError });
        }

        const messages = await db
          .select({
            sender: tutorMessages.sender,
            content: tutorMessages.content,
          })
          .from(tutorMessages)
          .where(eq(tutorMessages.sessionId, session.id))
          .orderBy(asc(tutorMessages.createdAt));

        if (messages.length === 0) {
          return reply.status(400).send({
            error: "Session has no messages to generate flashcards from",
          });
        }

        const transcriptText = messages
          .map((m) => `${m.sender}: ${m.content}`)
          .join("\n\n");

        const generated = await generateCardsWithAiTutor({
          spaceId: session.spaceId,
          ownerId,
          contextTitle: session.title ?? "Tutor Session Transcript",
          contextText: transcriptText,
          count,
        });

        const inserted = await db
          .insert(recallCards)
          .values(
            generated.map((card) => ({
              userId: ownerId,
              spaceId: session.spaceId,
              topicId: topicId ?? null,
              sourceId: sourceId ?? null,
              frontPrompt: card.frontPrompt,
              backAnswer: card.backAnswer,
            })),
          )
          .returning();

        return reply.status(201).send({
          sessionId: session.id,
          count: inserted.length,
          cards: inserted,
        });
      } catch (err) {
        request.log.error(err);
        return reply
          .status(500)
          .send({ error: "Failed to generate flashcards from session" });
      }
    },
  );

  // POST /api/v1/recall-cards/generate-from-source
  app.post(
    "/generate-from-source",
    {
      preHandler: [authenticate],
      schema: { body: generateFromSourceJsonSchema },
    },
    async (request, reply) => {
      const parsed = generateFromSourceSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Validation failed",
          details: z.flattenError(parsed.error),
        });
      }

      const ownerId = userId(request);
      const { sourceId, topicId, count } = parsed.data;

      try {
        const [row] = await db
          .select({
            source: studySources,
            spaceOwnerId: studySpaces.ownerId,
            spaceVisibility: studySpaces.visibility,
          })
          .from(studySources)
          .innerJoin(studySpaces, eq(studySources.spaceId, studySpaces.id))
          .where(eq(studySources.id, sourceId))
          .limit(1);

        if (
          !row ||
          (row.spaceOwnerId !== ownerId && row.spaceVisibility !== "PUBLIC")
        ) {
          return reply.status(404).send({ error: "Study source not found" });
        }

        if (!row.source.rawText || row.source.rawText.trim().length === 0) {
          return reply.status(400).send({
            error:
              "Study source has no text content to generate flashcards from",
          });
        }

        const refError = await validateSpaceRefs({
          spaceId: row.source.spaceId,
          topicId,
        });
        if (refError) {
          return reply.status(400).send({ error: refError });
        }

        const generated = await generateCardsWithAiTutor({
          spaceId: row.source.spaceId,
          ownerId,
          contextTitle: row.source.title ?? "Tutor Session Transcript",
          contextText: row.source.rawText,
          count,
        });

        const inserted = await db
          .insert(recallCards)
          .values(
            generated.map((card) => ({
              userId: ownerId,
              spaceId: row.source.spaceId,
              topicId: topicId ?? null,
              sourceId: row.source.id,
              frontPrompt: card.frontPrompt,
              backAnswer: card.backAnswer,
            })),
          )
          .returning();

        return reply.status(201).send({
          sourceId: row.source.id,
          count: inserted.length,
          cards: inserted,
        });
      } catch (err) {
        request.log.error(err);
        return reply
          .status(500)
          .send({ error: "Failed to generate flashcards from source" });
      }
    },
  );

  // GET /api/v1/recall-cards/due
  app.get(
    "/due",
    { preHandler: [authenticate], schema: { querystring: dueQueryJsonSchema } },
    async (request, reply) => {
      const parsed = dueQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid query parameters",
          details: z.flattenError(parsed.error),
        });
      }

      const ownerId = userId(request);
      const { spaceId, topicId, limit } = parsed.data;

      try {
        const conditions = [
          eq(recallCards.userId, ownerId),
          lte(recallCards.nextReviewAt, new Date()),
        ];

        if (spaceId) {
          conditions.push(eq(recallCards.spaceId, spaceId));
        }
        if (topicId) {
          conditions.push(eq(recallCards.topicId, topicId));
        }

        const dueCards = await db
          .select()
          .from(recallCards)
          .where(and(...conditions))
          .orderBy(asc(recallCards.nextReviewAt))
          .limit(limit);

        return reply.send({ count: dueCards.length, cards: dueCards });
      } catch (err) {
        request.log.error(err);
        return reply.status(500).send({ error: "Failed to fetch due cards" });
      }
    },
  );

  // POST /api/v1/recall-cards/:id/review
  app.post(
    "/:id/review",
    {
      preHandler: [authenticate],
      schema: { params: cardIdParamJsonSchema, body: reviewCardJsonSchema },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = reviewCardSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Validation failed",
          details: z.flattenError(parsed.error),
        });
      }

      const ownerId = userId(request);
      const { quality } = parsed.data;

      try {
        const result = await db.transaction(async (tx) => {
          const [card] = await tx
            .select()
            .from(recallCards)
            .where(and(eq(recallCards.id, id), eq(recallCards.userId, ownerId)))
            .limit(1);

          if (!card) {
            return null;
          }

          const schedule = calculateSm2(
            quality,
            card.easeFactor,
            card.intervalDays,
            card.repetitions,
          );

          const [updatedCard] = await tx
            .update(recallCards)
            .set({
              easeFactor: schedule.easeFactor,
              intervalDays: schedule.intervalDays,
              repetitions: schedule.repetitions,
              nextReviewAt: schedule.nextReviewAt,
            })
            .where(eq(recallCards.id, card.id))
            .returning();

          if (card.topicId) {
            const qualityPercent = (quality / 5) * 100;
            await tx
              .insert(topicMastery)
              .values({
                userId: ownerId,
                topicId: card.topicId,
                masteryScore: qualityPercent,
                attemptCount: 1,
                nextReviewAt: schedule.nextReviewAt,
                updatedAt: new Date(),
              })
              .onConflictDoUpdate({
                target: [topicMastery.userId, topicMastery.topicId],
                set: {
                  masteryScore: sql`ROUND((${topicMastery.masteryScore} * 0.7 + ${qualityPercent} * 0.3)::numeric, 2)`,
                  attemptCount: sql`${topicMastery.attemptCount} + 1`,
                  nextReviewAt: schedule.nextReviewAt,
                  updatedAt: new Date(),
                },
              });
          }

          return updatedCard;
        });

        if (!result) {
          return reply.status(404).send({ error: "Recall card not found" });
        }

        return reply.send({ card: result });
      } catch (err) {
        request.log.error(err);
        return reply
          .status(500)
          .send({ error: "Failed to record card review" });
      }
    },
  );
}
