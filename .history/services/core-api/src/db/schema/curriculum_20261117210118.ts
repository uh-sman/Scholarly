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
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { users } from "./people.js";
import { examTypeEnum } from "./enums.js";

export const courses = pgTable("courses", {
  id: uuid("id").defaultRandom().primaryKey(),
  title: text("title").notNull(),
  slug: text("slug").notNull().unique(),
  description: text("description"),
  isMarketplace: boolean("is_marketplace").default(false).notNull(),
  isPublished: boolean("is_published").default(false).notNull(),
  authorId: uuid("author_id").references(() => users.id),
  priceNaira: integer("price_naira").default(0).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const topics = pgTable("topics", {
  id: uuid("id").defaultRandom().primaryKey(),
  courseId: uuid("course_id")
    .notNull()
    .references(() => courses.id, { onDelete: "cascade" }),
  parentId: uuid("parent_id").references((): AnyPgColumn => topics.id),
  title: text("title").notNull(),
  orderIndex: integer("order_index").default(0).notNull(),
});

export const lessons = pgTable("lessons", {
  id: uuid("id").defaultRandom().primaryKey(),
  topicId: uuid("topic_id")
    .notNull()
    .references(() => topics.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  contentMd: text("content_md").notNull(),
  summary: text("summary"),
  orderIndex: integer("order_index").default(0).notNull(),
  reviewStatus: lessonReviewStatusEnum("lesson_review_status")
    .default("DRAFT")
    .notNull(), // TODO: add enum
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const contentChunks = pgTable(
  "content_chunks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    topicId: uuid("topic_id").references(() => topics.id),
    sourceType: text("source_type").notNull(), // "SYLLABUS", "LESSON_NOTE", "PAST_QUESTION"
    exam: examTypeEnum("exam"),
    year: integer("year"),
    content: text("content").notNull(),
    embedding: vector("embedding", { dimensions: 1536 }),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("content_chunks_course_topic_idx").on(table.courseId, table.topicId),
    index("content_chunks_embedding_hnsw_idx").using(
      "hnsw",
      table.embedding.op("vector_cosine_ops"),
    ),
  ],
);
function lessonReviewStatusEnum(name: string) {
  return pgEnum(name, ["DRAFT", "IN_REVIEW", "APPROVED", "REJECTED"]);
}
