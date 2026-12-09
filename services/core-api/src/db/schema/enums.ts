import { pgEnum } from "drizzle-orm/pg-core";

// ==========================================
// 1. PEOPLE & ACCOUNTS
// ==========================================

export const userRoleEnum = pgEnum("user_role", [
  "STUDENT",
  "PROFESSIONAL",
  "SELF_LEARNER",
  "PARENT",
  "TEACHER",
  "SCHOOL_ADMIN",
  "SPONSOR",
  "REVIEWER",
  "STAFF",
  "LEARNER",
]);

export const parentLinkStatusEnum = pgEnum("parent_link_status", [
  "PENDING",
  "ACTIVE",
  "DISCONNECT_REQUESTED",
  "REJECTED",
  "REVOKED",
  "EXPIRED",
]);

// ==========================================
// 2. STUDY SPACES & CONTENT INGESTION
// ==========================================

export const spaceVisibilityEnum = pgEnum("space_visibility", [
  "PRIVATE", // Personal workspace (e.g., uploaded PDFs, notes)
  "SHARED_GROUP", // Study group or cohort workspace
  "PUBLIC", // Open/marketplace curriculum
]);

export const contentSourceTypeEnum = pgEnum("content_source_type", [
  "PDF",
  "MARKDOWN_NOTE",
  "WEB_ARTICLE",
  "SYLLABUS",
  "LESSON_NOTE",
  "PAST_QUESTION",
]);

export const processingStatusEnum = pgEnum("processing_status", [
  "PENDING",
  "PROCESSING",
  "READY",
  "FAILED",
]);

export const lessonReviewStatusEnum = pgEnum("lesson_review_status", [
  "DRAFT",
  "IN_REVIEW",
  "APPROVED",
  "REJECTED",
]);

// ==========================================
// 3. EXAMS, QUESTIONS & ACTIVE RECALL
// ==========================================

export const examCategoryEnum = pgEnum("exam_category", [
  "PRE_PROFESSIONAL", // UTME, WAEC, NECO
  "PROFESSIONAL", // AWS, CFA, ICAN, Bar, Medical Licensing
  "ACADEMIC", // University coursework
  "SELF_PACED", // General upskilling / personal study
]);

export const examTypeEnum = pgEnum("exam_type", [
  "UTME",
  "WAEC",
  "NECO",
  "CUSTOM",
]);

export const difficultyLevelEnum = pgEnum("difficulty", [
  "EASY",
  "MEDIUM",
  "HARD",
]);

export const questionTypeEnum = pgEnum("question_type", [
  "MCQ",
  "TRUE_FALSE",
  "FREE_TEXT",
]);

export const questionStatusEnum = pgEnum("question_status", [
  "DRAFT",
  "PENDING",
  "APPROVED",
  "REJECTED",
]);

export const examStatusEnum = pgEnum("exam_status", [
  "DRAFT",
  "PENDING",
  "APPROVED",
  "PUBLISHED",
  "ARCHIVED",
  "REJECTED",
]);

// ==========================================
// 4. AI TUTOR & QUALITY REVIEW
// ==========================================

export const tutorModeEnum = pgEnum("tutor_mode", [
  "SOCRATIC", // Guides with hints & questions instead of handing out answers
  "FEYNMAN_TEACH_BACK", // User explains the concept; AI identifies gaps
  "CONCEPT_DEEP_DIVE", // First-principles structured breakdown
  "EXAM_DRILL", // Timed active-recall practice
]);

export const flagStatusEnum = pgEnum("flag_status", [
  "PENDING",
  "UNDER_REVIEW",
  "RESOLVED",
  "DISMISSED",
]);

export const flagResolutionEnum = pgEnum("flag_resolution", [
  "APPROVED",
  "CORRECTED",
  "REJECTED",
]);

// ==========================================
// 5. BILLING & PAYMENTS
// ==========================================

export const subscriptionStatusEnum = pgEnum("subscription_status", [
  "ACTIVE",
  "PAST_DUE",
  "CANCELED",
  "EXPIRED",
]);

export const paymentStatusEnum = pgEnum("payment_status", [
  "PENDING",
  "SUCCESSFUL",
  "FAILED",
  "REFUNDED",
]);

export type UserRole = (typeof userRoleEnum.enumValues)[number];
export type TutorMode = (typeof tutorModeEnum.enumValues)[number];
export type ContentSourceType =
  (typeof contentSourceTypeEnum.enumValues)[number];
