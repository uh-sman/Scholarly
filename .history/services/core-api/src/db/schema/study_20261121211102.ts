import {
  pgTable,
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
import { users } from "./people";
import {
  spaceVisibilityEnum,
  contentSourceTypeEnum,
  processingStatusEnum,
  examTypeEnum,
} from "./enums";

export const studySpaces = pgTable(
  "study_spaces",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ownerId: uuid("owner_id").references(() => users.id, {
      onDelete: "cascade",
    }), // Null if official platform course
    title: text("title").notNull(), // e.g., "Distributed Systems", "UTME Physics", "Contract Law"
    slug: text("slug").notNull().unique(),
    description: text("description"),
    visibility: spaceVisibilityEnum("visibility").default("PRIVATE").notNull(),
    isMarketplace: boolean("is_marketplace").default(false).notNull(),
    priceNaira: integer("price_naira").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("study_spaces_owner_idx").on(table.ownerId)],
);

export const topics = pgTable("topics", {
  id: uuid("id").defaultRandom().primaryKey(),
  spaceId: uuid("space_id")
    .notNull()
    .references(() => studySpaces.id, { onDelete: "cascade" }),
  parentId: uuid("parent_id").references((): AnyPgColumn => topics.id),
  title: text("title").notNull(),
  orderIndex: integer("order_index").default(0).notNull(),
});

export const studySources = pgTable(
  "study_sources",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => studySpaces.id, { onDelete: "cascade" }),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    sourceType: sourceTypeEnum("source_type").notNull(),
    storageUrl: text("storage_url"), // Cloud Storage / Supabase Storage path
    rawText: text("raw_text"), // For direct pasted notes or Markdown
    status: processingStatusEnum("status").default("PENDING").notNull(),
    pageCount: integer("page_count"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("study_sources_space_user_idx").on(table.spaceId, table.uploadedBy),
  ],
);

export const lessons = pgTable("lessons", {
  id: uuid("id").defaultRandom().primaryKey(),
  topicId: uuid("topic_id")
    .notNull()
    .references(() => topics.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  contentMd: text("content_md").notNull(),
  summary: text("summary"), // Offline low-data summary
  orderIndex: integer("order_index").default(0).notNull(),
  isReviewed: boolean("is_reviewed").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const contentChunks = pgTable(
  "content_chunks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => studySpaces.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id").references(() => studySources.id, {
      onDelete: "cascade",
    }),
    topicId: uuid("topic_id").references(() => topics.id),
    ownerId: uuid("owner_id").references(() => users.id, {
      onDelete: "cascade",
    }), // Isolates private user uploads
    sourceType: sourceTypeEnum("source_type").notNull(),
    exam: examTypeEnum("exam"),
    year: integer("year"),
    content: text("content").notNull(),
    embedding: vector("embedding", { dimensions: 1536 }),
    metadata: jsonb("metadata"), // e.g., { pageNumber: 12, section: "CAP Theorem" }
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("content_chunks_space_owner_idx").on(table.spaceId, table.ownerId),
    index("content_chunks_embedding_hnsw_idx").using(
      "hnsw",
      table.embedding.op("vector_cosine_ops"),
    ),
  ],
);
function sourceTypeEnum(arg0: string) {
  throw new Error("Function not implemented.");
}
