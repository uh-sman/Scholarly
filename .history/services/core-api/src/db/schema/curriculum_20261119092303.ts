import {
  pgTable,
  pgEnum,
  uuid,
  text,
  boolean,
  integer,
  timestamp,
  jsonb,
  vector,
  index,
  uniqueIndex,
  foreignKey,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

import { users } from "./people.js";
import {
  contentSourceTypeEnum,
  examTypeEnum,
  lessonReviewStatusEnum,
} from "./enums.js";

// ==========================================
// COURSES
// ==========================================

export const courses = pgTable("courses", {
  id: uuid("id").defaultRandom().primaryKey(),

  title: text("title").notNull(),

  slug: text("slug").notNull().unique(),

  description: text("description"),

  isMarketplace: boolean("is_marketplace").default(false).notNull(),

  isPublished: boolean("is_published").default(false).notNull(),

  authorId: uuid("author_id").references(() => users.id),

  priceNaira: integer("price_naira").default(0).notNull(),

  createdAt: timestamp("created_at", {
    withTimezone: true,
  })
    .defaultNow()
    .notNull(),

  updatedAt: timestamp("updated_at", {
    withTimezone: true,
  })
    .defaultNow()
    .notNull(),
});

// ==========================================
// TOPICS
// ==========================================

export const topics = pgTable(
  "topics",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, {
        onDelete: "cascade",
      }),

    parentId: uuid("parent_id"),

    title: text("title").notNull(),

    description: text("description"),

    orderIndex: integer("order_index").default(0).notNull(),
  },
  (table) => [
    // Required as a referenced unique key for composite foreign keys.
    uniqueIndex("topics_id_course_id_unique").on(table.id, table.courseId),

    // A child topic must have a parent belonging to the same course.
    foreignKey({
      columns: [table.parentId, table.courseId],
      foreignColumns: [table.id, table.courseId],
      name: "topics_parent_same_course_fk",
    }),
  ],
);

// ==========================================
// LESSONS
// ==========================================

export const lessons = pgTable(
  "lessons",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    topicId: uuid("topic_id")
      .notNull()
      .references(() => topics.id, {
        onDelete: "cascade",
      }),

    title: text("title").notNull(),

    contentMd: text("content_md").notNull(),

    summary: text("summary"),

    learningObjectives: jsonb("learning_objectives"),

    orderIndex: integer("order_index").default(0).notNull(),

    reviewStatus: lessonReviewStatusEnum("review_status")
      .default("DRAFT")
      .notNull(),

    reviewedBy: uuid("reviewed_by").references(() => users.id),

    reviewedAt: timestamp("reviewed_at", {
      withTimezone: true,
    }),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),

    updatedAt: timestamp("updated_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // Allows content chunks to reference a lesson and its topic together.
    uniqueIndex("lessons_id_topic_id_unique").on(table.id, table.topicId),
  ],
);

// ==========================================
// CONTENT CHUNKS
// ==========================================

export const contentChunks = pgTable(
  "content_chunks",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, {
        onDelete: "cascade",
      }),

    topicId: uuid("topic_id").notNull(),

    sourceType: contentSourceTypeEnum("source_type").notNull(),

    // ID of the original source record.
    // Examples: syllabus record, lesson record, past-question record.
    sourceId: uuid("source_id").notNull(),

    // Populated only when sourceType is LESSON_NOTE.
    lessonId: uuid("lesson_id"),

    exam: examTypeEnum("exam"),

    year: integer("year"),

    content: text("content").notNull(),

    embedding: vector("embedding", {
      dimensions: 1536,
    }),

    metadata: jsonb("metadata"),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // Course/topic filtering.
    index("content_chunks_course_topic_idx").on(table.courseId, table.topicId),

    // Semantic vector search.
    index("content_chunks_embedding_hnsw_idx").using(
      "hnsw",
      table.embedding.op("vector_cosine_ops"),
    ),

    // Keyword search for hybrid retrieval.
    index("content_chunks_content_search_idx").using(
      "gin",
      sql`to_tsvector('simple', ${table.content})`,
    ),

    // A topic must belong to the same course as the content chunk.
    foreignKey({
      columns: [table.topicId, table.courseId],
      foreignColumns: [topics.id, topics.courseId],
      name: "content_chunks_topic_same_course_fk",
    }),

    // A lesson must belong to the specified topic.
    foreignKey({
      columns: [table.lessonId, table.topicId],
      foreignColumns: [lessons.id, lessons.topicId],
      name: "content_chunks_lesson_same_topic_fk",
    }),

    // Lesson chunks must identify the same lesson through sourceId
    // and lessonId. Other source types must not have lessonId.
    check(
      "content_chunks_source_lesson_consistency",
      sql`
        (
          ${table.sourceType} = 'LESSON_NOTE'
          AND ${table.lessonId} IS NOT NULL
          AND ${table.sourceId} = ${table.lessonId}
        )
        OR
        (
          ${table.sourceType} <> 'LESSON_NOTE'
          AND ${table.lessonId} IS NULL
        )
      `,
    ),
  ],
);
