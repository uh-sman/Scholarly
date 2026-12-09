import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  integer,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { examTypeEnum, parentLinkStatusEnum, userRoleEnum } from "./enums.js";

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").unique(),
  phone: text("phone").unique(),
  passwordHash: text("password_hash"),
  googleId: text("google_id").unique(),
  roles: userRoleEnum("roles").array().default(["STUDENT"]).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

// Reusable safe column selector so passwordHash is never accidentally returned
export const safeUserColumns = {
  id: users.id,
  email: users.email,
  phone: users.phone,
  roles: users.roles,
  isActive: users.isActive,
  createdAt: users.createdAt,
};

export const profiles = pgTable("profiles", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  fullName: text("full_name").notNull(),
  avatarUrl: text("avatar_url"),
  dateOfBirth: timestamp("date_of_birth", { withTimezone: true }),
  targetExams: examTypeEnum("target_exams").array().default([]).notNull(),
  lowData: boolean("low_data_mod").default(false).notNull(),
  studyStreak: integer("study_streak").default(0).notNull(),
  lastActiveAt: timestamp("last_Active_at", { withTimezone: true }),
});

export const parentLinks = pgTable(
  "parent_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    parentId: uuid("parent_id")
      .notNull()
      .references(() => users.id),

    studentId: uuid("student_id")
      .notNull()
      .references(() => users.id),

    inviteCode: text("invite_code").unique(),

    status: parentLinkStatusEnum("status").default("PENDING").notNull(),

    disconnectRequestedAt: timestamp("disconnect_requested_at", {
      withTimezone: true,
    }),

    disconnectRespondedAt: timestamp("disconnect_responded_at", {
      withTimezone: true,
    }),

    revokedAt: timestamp("revoked_at", {
      withTimezone: true,
    }),

    revokedBy: uuid("revoked_by").references(() => users.id),

    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("parent_student_unique_idx").on(
      table.parentId,
      table.studentId,
    ),
  ],
);

export const consents = pgTable("consents", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  grantedBy: text("granted_by").notNull(),
  method: text("method").notNull(),
  ipAddress: text("ip_address"),
  grantedAt: timestamp("granted_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});
