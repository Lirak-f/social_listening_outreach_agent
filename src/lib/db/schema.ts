// Database tables (Drizzle + Postgres). Mirrors docs/ARCHITECTURE.md section 9.
// Only posts that carry at least one signal are stored. Posts without a signal
// leave a row in `processed` (platform + id only, no content) so we skip them next time.

import {
  boolean,
  index,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { PLATFORMS } from "@/lib/sources/types";

export const platformEnum = pgEnum("platform", PLATFORMS);
// No "dismissed" status on purpose: dismissing a person deletes their row (and, by cascade,
// their posts, signals and drafts). Product rule: dismissed people are deleted.
export const personStatusEnum = pgEnum("person_status", ["new", "reviewing", "contacted"]);
export const subjectEnum = pgEnum("signal_subject", ["self", "other", "unclear"]);
export const timingEnum = pgEnum("signal_timing", ["past", "current", "upcoming"]);
export const draftChannelEnum = pgEnum("draft_channel", ["reply", "message"]);
export const draftStatusEnum = pgEnum("draft_status", [
  "pending",
  "approved",
  "rejected",
  "actioned",
]);

// Every timestamp is stored with its time zone.
const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

export const searches = pgTable("searches", {
  id: uuid("id").primaryKey().defaultRandom(),
  query: text("query").notNull(),
  sources: platformEnum("sources").array().notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamptz("created_at").notNull().defaultNow(),
  lastRunAt: timestamptz("last_run_at"),
});

export const people = pgTable(
  "people",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    platform: platformEnum("platform").notNull(),
    externalId: text("external_id").notNull(),
    handle: text("handle").notNull(),
    displayName: text("display_name"),
    profileUrl: text("profile_url"),
    bio: text("bio"),
    score: real("score").notNull().default(0),
    lastSignalAt: timestamptz("last_signal_at"),
    status: personStatusEnum("status").notNull().default("new"),
    doNotContact: boolean("do_not_contact").notNull().default(false),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (t) => [unique("people_platform_external_id").on(t.platform, t.externalId)],
);

export const posts = pgTable(
  "posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    platform: platformEnum("platform").notNull(),
    externalId: text("external_id").notNull(),
    url: text("url").notNull(),
    text: text("text").notNull(),
    postedAt: timestamptz("posted_at").notNull(),
    lang: text("lang"),
    fromFixture: boolean("from_fixture").notNull().default(false),
    fetchedAt: timestamptz("fetched_at").notNull().defaultNow(),
    searchId: uuid("search_id").references(() => searches.id, { onDelete: "set null" }),
  },
  (t) => [
    unique("posts_platform_external_id").on(t.platform, t.externalId),
    index("posts_person_id_idx").on(t.personId),
  ],
);

export const signals = pgTable(
  "signals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // a taxonomy id from src/config/signals.ts
    tier: smallint("tier").notNull(), // 1 (direct intent) .. 4 (new responsibility)
    subject: subjectEnum("subject").notNull(),
    timing: timingEnum("timing").notNull(),
    evidence: text("evidence").notNull(), // exact quote from the post
    confidence: real("confidence").notNull(),
    sensitive: boolean("sensitive").notNull().default(false),
    score: real("score").notNull(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (t) => [index("signals_person_id_idx").on(t.personId)],
);

export const drafts = pgTable(
  "drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    signalId: uuid("signal_id").references(() => signals.id, { onDelete: "set null" }),
    channel: draftChannelEnum("channel").notNull(),
    text: text("text").notNull(), // what the LLM wrote
    editedText: text("edited_text"), // what the reviewer changed it to
    status: draftStatusEnum("status").notNull().default("pending"),
    reviewer: text("reviewer"),
    reviewedAt: timestamptz("reviewed_at"),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (t) => [index("drafts_person_id_idx").on(t.personId)],
);

// No foreign keys: audit rows must outlive the people they mention being deleted.
export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  actor: text("actor").notNull(),
  action: text("action").notNull(), // e.g. "draft.approve"
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  meta: jsonb("meta"),
  at: timestamptz("at").notNull().defaultNow(),
});

// Dedupe for posts that had no signal. Stores no content.
export const processed = pgTable(
  "processed",
  {
    platform: platformEnum("platform").notNull(),
    externalId: text("external_id").notNull(),
    processedAt: timestamptz("processed_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.platform, t.externalId] })],
);

// Authors a reviewer marked "do not contact". Platform + author id only, no content.
// Kept apart from `people` on purpose: people rows are deleted on dismiss and by the 30-day
// retention job, but this choice must last, so the retention job leaves this table alone.
// ingest() skips posts by these authors before any LLM call.
export const doNotContact = pgTable(
  "do_not_contact",
  {
    platform: platformEnum("platform").notNull(),
    externalId: text("external_id").notNull(), // the author's id on that platform
    actor: text("actor").notNull(), // the reviewer who set it
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.platform, t.externalId] })],
);

// Login attempts per client, for the rate limit (D41). `ipKey` is an HMAC of the IP, not the IP.
// Rows older than the window are deleted on every attempt, and a successful login deletes its own.
export const loginAttempts = pgTable(
  "login_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ipKey: text("ip_key").notNull(),
    at: timestamptz("at").notNull().defaultNow(),
  },
  (t) => [index("login_attempts_ip_key_at_idx").on(t.ipKey, t.at)],
);
