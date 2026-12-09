import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
} from "drizzle-orm/pg-core";
import { users } from "./people";
import { organizations } from "./organizations";
import { subscriptionStatusEnum, paymentStatusEnum } from "./enums";

export const plans = pgTable("plans", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  code: text("code").notNull().unique(),
  priceNaira: integer("price_naira").notNull(),
  durationDays: integer("duration_days").notNull(),
  dailyTutorLimit: integer("daily_tutor_limit").notNull(),
  isActive: boolean("is_active").default(true).notNull(),
});

export const subscriptions = pgTable("subscriptions", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  planId: uuid("plan_id")
    .notNull()
    .references(() => plans.id),
  status: subscriptionStatusEnum("status").default("ACTIVE").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const payments = pgTable("payments", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  gateway: text("gateway").notNull(), // "PAYSTACK" or "FLUTTERWAVE"
  gatewayReference: text("gateway_reference").notNull().unique(),
  amountNaira: integer("amount_naira").notNull(),
  status: paymentStatusEnum("status").default("PENDING").notNull(),
  rawWebhook: jsonb("raw_webhook"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const invoices = pgTable("invoices", {
  id: uuid("id").defaultRandom().primaryKey(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  amountNaira: integer("amount_naira").notNull(),
  status: paymentStatusEnum("status").default("PENDING").notNull(),
  dueDate: timestamp("due_date", { withTimezone: true }).notNull(),
  paidAt: timestamp("paid_at", { withTimezone: true }),
});

export const vouchers = pgTable("vouchers", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: text("code").notNull().unique(),
  discountPct: integer("discount_pct").notNull(),
  maxUses: integer("max_uses").default(1).notNull(),
  usedCount: integer("used_count").default(0).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
});

export const payouts = pgTable("payouts", {
  id: uuid("id").defaultRandom().primaryKey(),
  teacherId: uuid("teacher_id")
    .notNull()
    .references(() => users.id),
  amountNaira: integer("amount_naira").notNull(),
  status: paymentStatusEnum("status").default("PENDING").notNull(),
  processedAt: timestamp("processed_at", { withTimezone: true }),
});
