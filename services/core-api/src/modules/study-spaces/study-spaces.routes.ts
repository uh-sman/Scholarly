import { type FastifyInstance } from "fastify";
import { z } from "zod";
import { and, asc, eq, or } from "drizzle-orm";
import { db } from "../../db";
import { authenticate } from "../../common/auth";
import { studySpaces, topics, studySources } from "../../db/schema";
import { aiTutorClient } from "../../common/ai-tutor.client";

const ALLOWED_SOURCE_TYPES = [
  "PDF",
  "MARKDOWN_NOTE",
  "WEB_ARTICLE",
  "SYLLABUS",
  "LESSON_NOTE",
  "PAST_QUESTION",
] as const;

type AllowedSourceType = (typeof ALLOWED_SOURCE_TYPES)[number];

const idParamJsonSchema = {
  type: "object",
  required: ["id"],
  properties: {
    id: { type: "string", format: "uuid" },
  },
};

const createSpaceJsonSchema = {
  type: "object",
  required: ["title"],
  properties: {
    title: { type: "string", minLength: 2, maxLength: 120 },
    slug: { type: "string", maxLength: 120 },
    description: { type: "string", maxLength: 2000 },
    visibility: {
      type: "string",
      enum: ["PRIVATE", "SHARED_GROUP", "PUBLIC"],
      default: "PRIVATE",
    },
    isMarketplace: { type: "boolean", default: false },
    priceNaira: { type: "integer", minimum: 0, default: 0 },
  },
};

const addTopicJsonSchema = {
  type: "object",
  required: ["title"],
  properties: {
    title: { type: "string", minLength: 2, maxLength: 160 },
    parentId: { type: "string", format: "uuid" },
    orderIndex: { type: "integer", minimum: 0, default: 0 },
  },
};

const registerSourceJsonSchema = {
  type: "object",
  required: ["title", "sourceType"],
  properties: {
    title: { type: "string", minLength: 2, maxLength: 160 },
    sourceType: {
      type: "string",
      enum: [...ALLOWED_SOURCE_TYPES],
    },
    storageUrl: { type: "string", format: "uri" },
    rawText: { type: "string", minLength: 1 },
    pageCount: { type: "integer", minimum: 1 },
  },
};

const uploadSourceJsonSchema = {
  type: "object",
  required: ["file"],
  properties: {
    file: { type: "string", format: "binary" },
    topicId: { type: "string", format: "uuid" },
    title: { type: "string", minLength: 1, maxLength: 255 },
    sourceType: {
      type: "string",
      enum: [...ALLOWED_SOURCE_TYPES],
    },
    exam: { type: "string", maxLength: 120 },
    year: { type: "integer" },
  },
};

const createSpaceSchema = z.object({
  title: z.string().trim().min(2).max(120),
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must be lowercase kebab-case")
    .max(120)
    .optional(),
  description: z.string().trim().max(2000).optional(),
  visibility: z.enum(["PRIVATE", "SHARED_GROUP", "PUBLIC"]).default("PRIVATE"),
  isMarketplace: z.boolean().default(false),
  priceNaira: z.number().int().nonnegative().default(0),
});

const addTopicSchema = z.object({
  title: z.string().trim().min(2).max(160),
  parentId: z.string().uuid().optional(),
  orderIndex: z.number().int().nonnegative().default(0),
});

const registerSourceSchema = z
  .object({
    title: z.string().trim().min(2).max(160),
    sourceType: z.enum(ALLOWED_SOURCE_TYPES),
    storageUrl: z.string().trim().url().optional(),
    rawText: z.string().trim().min(1).optional(),
    pageCount: z.number().int().positive().optional(),
  })
  .refine((data) => data.storageUrl || data.rawText, {
    message: "Either storageUrl or rawText is required",
  });

function slugify(title: string): string {
  return title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function userId(request: Parameters<typeof authenticate>[0]): string {
  return (request.user as { sub: string }).sub;
}

function resolveSourceType(
  rawValue: string,
  filename: string,
): AllowedSourceType {
  const upper = rawValue.toUpperCase();
  if ((ALLOWED_SOURCE_TYPES as readonly string[]).includes(upper)) {
    return upper as AllowedSourceType;
  }
  return filename.toLowerCase().endsWith(".pdf") ? "PDF" : "LESSON_NOTE";
}

export async function studySpaceRoutes(app: FastifyInstance) {
  app.post(
    "/",
    { preHandler: [authenticate], schema: { body: createSpaceJsonSchema } },
    async (request, reply) => {
      const parsed = createSpaceSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Validation failed",
          details: z.flattenError(parsed.error),
        });
      }

      const data = parsed.data;
      const baseSlug = data.slug ?? slugify(data.title);
      if (!baseSlug) {
        return reply
          .status(400)
          .send({ error: "A valid slug could not be generated" });
      }

      const uniqueSlug =
        baseSlug + "-" + crypto.randomUUID().replaceAll("-", "").slice(0, 6);

      try {
        const [space] = await db
          .insert(studySpaces)
          .values({
            ownerId: userId(request),
            title: data.title,
            slug: data.slug ?? uniqueSlug,
            description: data.description ?? null,
            visibility: data.visibility,
            isMarketplace: data.isMarketplace,
            priceNaira: data.priceNaira,
          })
          .returning();

        return reply.status(201).send({ space });
      } catch (err: unknown) {
        if (
          typeof err === "object" &&
          err !== null &&
          "code" in err &&
          err.code === "23505"
        ) {
          return reply
            .status(409)
            .send({ error: "A study space with this slug already exists" });
        }
        request.log.error(err);
        return reply
          .status(500)
          .send({ error: "Failed to create study space" });
      }
    },
  );

  app.get("/", { preHandler: [authenticate] }, async (request) => {
    const spaces = await db
      .select()
      .from(studySpaces)
      .where(eq(studySpaces.ownerId, userId(request)))
      .orderBy(asc(studySpaces.createdAt));

    return { spaces };
  });

  app.get(
    "/:id",
    { preHandler: [authenticate], schema: { params: idParamJsonSchema } },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const [space] = await db
        .select()
        .from(studySpaces)
        .where(
          and(
            eq(studySpaces.id, id),
            or(
              eq(studySpaces.ownerId, userId(request)),
              eq(studySpaces.visibility, "PUBLIC"),
            ),
          ),
        )
        .limit(1);

      if (!space) {
        return reply.status(404).send({ error: "Study space not found" });
      }

      const [spaceTopics, spaceSources] = await Promise.all([
        db
          .select()
          .from(topics)
          .where(eq(topics.spaceId, space.id))
          .orderBy(asc(topics.orderIndex)),
        db
          .select()
          .from(studySources)
          .where(eq(studySources.spaceId, space.id))
          .orderBy(asc(studySources.createdAt)),
      ]);

      return { space, topics: spaceTopics, sources: spaceSources };
    },
  );

  app.post(
    "/:id/topics",
    {
      preHandler: [authenticate],
      schema: { params: idParamJsonSchema, body: addTopicJsonSchema },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = addTopicSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Validation failed",
          details: z.flattenError(parsed.error),
        });
      }

      const [space] = await db
        .select({ id: studySpaces.id })
        .from(studySpaces)
        .where(
          and(eq(studySpaces.id, id), eq(studySpaces.ownerId, userId(request))),
        )
        .limit(1);

      if (!space) {
        return reply.status(404).send({ error: "Study space not found" });
      }

      const data = parsed.data;
      if (data.parentId) {
        const [parent] = await db
          .select({ id: topics.id })
          .from(topics)
          .where(
            and(eq(topics.id, data.parentId), eq(topics.spaceId, space.id)),
          )
          .limit(1);
        if (!parent) {
          return reply.status(400).send({
            error: "parentId must reference a topic in this study space",
          });
        }
      }

      const [topic] = await db
        .insert(topics)
        .values({
          spaceId: space.id,
          parentId: data.parentId ?? null,
          title: data.title,
          orderIndex: data.orderIndex,
        })
        .returning();

      return reply.status(201).send({ topic });
    },
  );

  app.post(
    "/:id/sources",
    {
      preHandler: [authenticate],
      schema: { params: idParamJsonSchema, body: registerSourceJsonSchema },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = registerSourceSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Validation failed",
          details: z.flattenError(parsed.error),
        });
      }

      const ownerId = userId(request);
      const [space] = await db
        .select({ id: studySpaces.id })
        .from(studySpaces)
        .where(and(eq(studySpaces.id, id), eq(studySpaces.ownerId, ownerId)))
        .limit(1);

      if (!space) {
        return reply.status(404).send({ error: "Study space not found" });
      }

      const data = parsed.data;
      const [source] = await db
        .insert(studySources)
        .values({
          spaceId: space.id,
          uploadedBy: ownerId,
          title: data.title,
          sourceType: data.sourceType,
          storageUrl: data.storageUrl ?? null,
          rawText: data.rawText ?? null,
          status: "PENDING",
          pageCount: data.pageCount ?? null,
        })
        .returning();
      if (!source) {
        return reply
          .status(500)
          .send({ error: "Failed to create study source" });
      }

      if (source.rawText && source.rawText.trim().length > 0) {
        try {
          await aiTutorClient.ingest({
            source_id: source.id,
            space_id: source.spaceId,
            owner_id: ownerId,
          });

          const [updatedSource] = await db
            .select()
            .from(studySources)
            .where(eq(studySources.id, source.id))
            .limit(1);

          return reply.status(201).send({ source: updatedSource ?? source });
        } catch (err) {
          request.log.error(
            { err, sourceId: source.id },
            "Failed to ingest study source into ai-tutor",
          );
          await db
            .update(studySources)
            .set({ status: "FAILED" })
            .where(eq(studySources.id, source.id));
        }
      }

      return reply.status(201).send({ source });
    },
  );

  app.post(
    "/:id/sources/upload",
    {
      preHandler: [authenticate],
      schema: {
        params: idParamJsonSchema,
        consumes: ["multipart/form-data"],
        // body: uploadSourceJsonSchema,
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const currentUserId = userId(request);
      const data = await (
        request as unknown as {
          file: () => Promise<
            | {
                fields: Record<string, { value?: unknown } | undefined>;
                filename: string;
                mimetype: string;
                toBuffer: () => Promise<Uint8Array>;
              }
            | undefined
          >;
        }
      ).file();

      if (!data) {
        return reply
          .status(400)
          .send({ error: "Missing file in multipart request" });
      }

      const [space] = await db
        .select({ id: studySpaces.id })
        .from(studySpaces)
        .where(
          and(eq(studySpaces.id, id), eq(studySpaces.ownerId, currentUserId)),
        )
        .limit(1);

      if (!space) {
        return reply.status(404).send({ error: "Study space not found" });
      }

      const fields = data.fields as Record<
        string,
        { value?: unknown } | undefined
      >;
      const topicIdRaw = String(fields["topicId"]?.value ?? "").trim();
      const titleRaw = String(fields["title"]?.value ?? "").trim();
      const sourceTypeRaw = String(fields["sourceType"]?.value ?? "").trim();
      const examRaw = String(fields["exam"]?.value ?? "").trim();
      const yearRaw = String(fields["year"]?.value ?? "").trim();

      if (topicIdRaw) {
        const [topic] = await db
          .select({ id: topics.id })
          .from(topics)
          .where(and(eq(topics.id, topicIdRaw), eq(topics.spaceId, space.id)))
          .limit(1);
        if (!topic) {
          return reply.status(400).send({
            error: "topicId must reference a topic in this study space",
          });
        }
      }

      const fileBuffer = await data.toBuffer();
      const filename = data.filename || "document.pdf";
      const resolvedTitle = titleRaw || filename;
      const resolvedSourceType = resolveSourceType(sourceTypeRaw, filename);

      const [createdSource] = await db
        .insert(studySources)
        .values({
          spaceId: space.id,
          uploadedBy: currentUserId,
          title: resolvedTitle,
          sourceType: resolvedSourceType,
          status: "PROCESSING",
        })
        .returning();

      if (!createdSource) {
        return reply
          .status(500)
          .send({ error: "Failed to create study source" });
      }

      const aiTutorUrl = process.env["AI_TUTOR_URL"]?.trim();
      if (!aiTutorUrl) {
        return reply.status(201).send({ source: createdSource });
      }

      const formData = new FormData();
      formData.append(
        "file",
        new Blob([new Uint8Array(fileBuffer)], {
          type: data.mimetype || "application/octet-stream",
        }),
        filename,
      );
      formData.append("source_id", createdSource.id);
      formData.append("space_id", space.id);
      if (topicIdRaw) formData.append("topic_id", topicIdRaw);
      formData.append("owner_id", currentUserId);
      formData.append("source_type", resolvedSourceType);
      if (examRaw) formData.append("exam", examRaw);
      if (yearRaw) formData.append("year", yearRaw);
      formData.append("replace_existing", "true");

      try {
        const ingestRes = await fetch(
          `${aiTutorUrl.replace(/\/+$/, "")}/v1/ingest/upload`,
          {
            method: "POST",
            body: formData,
          },
        );

        if (!ingestRes.ok) {
          const errText = await ingestRes.text();
          await db
            .update(studySources)
            .set({ status: "FAILED" })
            .where(eq(studySources.id, createdSource.id));
          return reply.status(502).send({
            error: "Failed to extract and ingest uploaded file",
            source: createdSource,
            detail: errText,
          });
        }

        const ingestData = await ingestRes.json();
        const [updatedSource] = await db
          .select()
          .from(studySources)
          .where(eq(studySources.id, createdSource.id))
          .limit(1);

        return reply.status(201).send({
          source: updatedSource ?? createdSource,
          ingestion: ingestData,
        });
      } catch (err) {
        request.log.error(
          { err, sourceId: createdSource.id },
          "Failed to reach ai-tutor upload ingestion endpoint",
        );
        await db
          .update(studySources)
          .set({ status: "FAILED" })
          .where(eq(studySources.id, createdSource.id));
        return reply.status(502).send({
          error: "Failed to extract and ingest uploaded file",
          source: createdSource,
        });
      }
    },
  );
}
