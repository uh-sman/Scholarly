import { pgEnum } from "drizzle-orm/pg-core";

export const userRoleEnum = pgEnum("user_role", [
  "STUDENT",
  "PARENT",
  "TEACHER",
  "SCHOOL_ADMIN",
  "SPONSOR",
  "REVIEWER",
  "STAFF",
]);

// export const examCategoryEnum = pgEnum("exam_category", [
//   "PRE_PROFESSIONAL",
//   "PROFESSIONAL",
//   "ACADEMIC",
// ]);

export const examTypeEnum = pgEnum("exam_type", [
  // Pre-professional
  "UTME",
  "WAEC",
  "NECO",
]);
export const difficultyLevelEnum = pgEnum("difficulty", [
  "EASY",
  "MEDIUM",
  "HARD",
]);
export const questionTypeEnum = pgEnum("question_type", ["MCQ", "TRUE_FALSE"]);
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
export const parentLinkStatusEnum = pgEnum("parent_link_status", [
  "PENDING",
  "ACTIVE",
  "DISCONNECT_REQUESTED",
  "REJECTED",
  "REVOKED",
  "EXPIRED",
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
