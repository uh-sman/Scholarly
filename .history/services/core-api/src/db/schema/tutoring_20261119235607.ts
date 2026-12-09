import { pgTable, uuid, text, boolean, timestamp } from "drizzle-orm/pg-core";
import { users } from "./people";
import { studySpaces } from "./study";
import { flagStatusEnum, tutorModeEnum } from "./enums";

export const tutorSessions = pgTable("tutor_sessions", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  spaceId: uuid("space_id")
    .notNull()
    .references(() => studySpaces.id, { onDelete: "cascade" }),
  mode: tutorModeEnum("mode").default("SOCRATIC").notNull(),
  title: text("title"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const tutorMessages = pgTable("tutor_messages", {
  id: uuid("id").defaultRandom().primaryKey(),
  sessionId: uuid("session_id")
    .notNull()
    .references(() => tutorSessions.id, { onDelete: "cascade" }),
  sender: text("sender").notNull(), // "USER" or "AI"
  content: text("content").notNull(),
  retrievedChunks: text("retrieved_chunks").array().default([]).notNull(),
  modelUsed: text("model_used"),
  wasCached: boolean("was_cached").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const answerFlags = pgTable("answer_flags", {
  id: uuid("id").defaultRandom().primaryKey(),
  messageId: uuid("message_id")
    .notNull()
    .references(() => tutorMessages.id, { onDelete: "cascade" }),
  flaggedBy: uuid("flagged_by")
    .notNull()
    .references(() => users.id),
  reason: text("reason"),
  status: flagStatusEnum("status").default("PENDING").notNull(),
  correction: text("correction"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});
