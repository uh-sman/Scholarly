import {
  pgTable,
  uuid,
  text,
  boolean,
  integer,
  doublePrecision,
  timestamp,
  primaryKey,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { studySpaces, topics, studySources } from "./study";
import { users } from "./people";
import { questionTypeEnum, examTypeEnum, difficultyEnum } from "./enums";

export const questions = pgTable(
  "questions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => studySpaces.id, { onDelete: "cascade" }),
    topicId: uuid("topic_id").references(() => topics.id, {
      onDelete: "set null",
    }),
    type: questionTypeEnum("type").default("MULTIPLE_CHOICE").notNull(),
    exam: examTypeEnum("exam"),
    year: integer("year"),
    difficulty: difficultyEnum("difficulty").default("MEDIUM").notNull(),
    body: text("body").notNull(),
    explanation: text("explanation"),
    rubric: text("rubric"), // Used by AI to evaluate free-text reasoning
  },
  (table) => [
    index("questions_space_topic_idx").on(table.spaceId, table.topicId),
  ],
);

export const questionOptions = pgTable("question_options", {
  id: uuid("id").defaultRandom().primaryKey(),
  questionId: uuid("question_id")
    .notNull()
    .references(() => questions.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  text: text("text").notNull(),
  isCorrect: boolean("is_correct").default(false).notNull(),
});

export const tests = pgTable("tests", {
  id: uuid("id").defaultRandom().primaryKey(),
  spaceId: uuid("space_id")
    .notNull()
    .references(() => studySpaces.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  isMockExam: boolean("is_mock_exam").default(false).notNull(),
  durationSeconds: integer("duration_seconds"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const testQuestions = pgTable(
  "test_questions",
  {
    testId: uuid("test_id")
      .notNull()
      .references(() => tests.id, { onDelete: "cascade" }),
    questionId: uuid("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "cascade" }),
    orderIndex: integer("order_index").default(0).notNull(),
  },
  (table) => [primaryKey({ columns: [table.testId, table.questionId] })],
);

export const attempts = pgTable("attempts", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  testId: uuid("test_id")
    .notNull()
    .references(() => tests.id, { onDelete: "cascade" }),
  score: doublePrecision("score"),
  maxScore: doublePrecision("max_score"),
  startedAt: timestamp("started_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
});

export const attemptAnswers = pgTable("attempt_answers", {
  id: uuid("id").defaultRandom().primaryKey(),
  attemptId: uuid("attempt_id")
    .notNull()
    .references(() => attempts.id, { onDelete: "cascade" }),
  questionId: uuid("question_id")
    .notNull()
    .references(() => questions.id, { onDelete: "cascade" }),
  selectedOption: text("selected_option"),
  freeTextAnswer: text("free_text_answer"),
  isCorrect: boolean("is_correct"),
  scoreAwarded: doublePrecision("score_awarded"),
  aiFeedback: text("ai_feedback"),
});

// Active Recall Flashcards & Spaced Repetition (SM-2)
export const recallCards = pgTable(
  "recall_cards",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => studySpaces.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id").references(() => studySources.id, {
      onDelete: "set null",
    }),
    topicId: uuid("topic_id").references(() => topics.id, {
      onDelete: "set null",
    }),
    frontPrompt: text("front_prompt").notNull(), // Concept question or Feynman prompt
    backAnswer: text("back_answer").notNull(), // Key points & explanation
    easeFactor: doublePrecision("ease_factor").default(2.5).notNull(),
    intervalDays: integer("interval_days").default(0).notNull(),
    repetitions: integer("repetitions").default(0).notNull(),
    nextReviewAt: timestamp("next_review_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("recall_cards_due_idx").on(table.userId, table.nextReviewAt),
  ],
);

export const topicMastery = pgTable(
  "topic_mastery",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    topicId: uuid("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    masteryScore: doublePrecision("mastery_score").default(0.0).notNull(), // 0.0 to 100.0
    attemptCount: integer("attempt_count").default(0).notNull(),
    nextReviewAt: timestamp("next_review_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("user_topic_mastery_unique_idx").on(
      table.userId,
      table.topicId,
    ),
  ],
);
