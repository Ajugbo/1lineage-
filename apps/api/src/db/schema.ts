import {
  boolean,
  check,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const familyRoleEnum = pgEnum("family_role", ["owner", "admin", "member"]);
export const livingStatusEnum = pgEnum("living_status", ["living", "deceased", "unknown"]);
export const datePrecisionEnum = pgEnum("date_precision", ["year", "month", "day"]);
export const parentLinkTypeEnum = pgEnum("parent_link_type", [
  "biological",
  "adoptive",
  "step",
  "guardian",
]);
export const partnershipStatusEnum = pgEnum("partnership_status", [
  "married",
  "partnered",
  "separated",
  "divorced",
  "unknown",
]);
export const inviteStatusEnum = pgEnum("invite_status", [
  "pending",
  "accepted",
  "expired",
  "revoked",
]);
export const claimStatusEnum = pgEnum("claim_status", ["pending", "approved", "rejected"]);
export const reactionKindEnum = pgEnum("reaction_kind", [
  "like",
  "love",
  "support",
  "celebrate",
]);

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  googleSubject: text("google_subject").notNull().unique(),
  email: text("email").notNull().unique(),
  displayName: text("display_name").notNull(),
  avatarUrl: text("avatar_url"),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const families = pgTable("families", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  createdByUserId: uuid("created_by_user_id").notNull().references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const familyMembers = pgTable(
  "family_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: familyRoleEnum("role").notNull().default("member"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("family_members_family_user_uq").on(table.familyId, table.userId),
    index("family_members_user_idx").on(table.userId),
  ],
);

export const persons = pgTable(
  "persons",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
    claimedByUserId: uuid("claimed_by_user_id").references(() => users.id, { onDelete: "set null" }),
    livingStatus: livingStatusEnum("living_status").notNull().default("unknown"),
    isUnknownIdentity: boolean("is_unknown_identity").notNull().default(false),
    isMinor: boolean("is_minor").notNull().default(false),
    isPrivate: boolean("is_private").notNull().default(true),
    birthDate: text("birth_date"),
    birthDatePrecision: datePrecisionEnum("birth_date_precision"),
    birthDateAbout: boolean("birth_date_about").notNull().default(false),
    deathDate: text("death_date"),
    deathDatePrecision: datePrecisionEnum("death_date_precision"),
    deathDateAbout: boolean("death_date_about").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("persons_family_claimed_user_uq")
      .on(table.familyId, table.claimedByUserId)
      .where(sql`${table.claimedByUserId} is not null`),
    index("persons_family_idx").on(table.familyId),
    check(
      "persons_birth_date_parts_ck",
      sql`(${table.birthDate} is null) = (${table.birthDatePrecision} is null)`,
    ),
    check(
      "persons_death_date_parts_ck",
      sql`(${table.deathDate} is null) = (${table.deathDatePrecision} is null)`,
    ),
  ],
);

export const personNames = pgTable(
  "person_names",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    personId: uuid("person_id").notNull().references(() => persons.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    value: text("value").notNull(),
    script: text("script"),
    isPrimary: boolean("is_primary").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("person_names_person_idx").on(table.personId),
    uniqueIndex("person_names_one_primary_uq")
      .on(table.personId)
      .where(sql`${table.isPrimary}`),
    check("person_names_kind_ck", sql`${table.kind} in ('birth', 'married', 'clan', 'nickname', 'other')`),
  ],
);

export const parentLinks = pgTable(
  "parent_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
    parentPersonId: uuid("parent_person_id").references(() => persons.id, { onDelete: "cascade" }),
    childPersonId: uuid("child_person_id").notNull().references(() => persons.id, { onDelete: "cascade" }),
    type: parentLinkTypeEnum("type").notNull(),
    isUnknownParent: boolean("is_unknown_parent").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("parent_links_family_child_idx").on(table.familyId, table.childPersonId),
    index("parent_links_parent_idx").on(table.parentPersonId),
    uniqueIndex("parent_links_known_edge_uq")
      .on(table.familyId, table.parentPersonId, table.childPersonId, table.type)
      .where(sql`${table.parentPersonId} is not null`),
    check(
      "parent_links_unknown_parent_ck",
      sql`(${table.parentPersonId} is null) = ${table.isUnknownParent}`,
    ),
    check(
      "parent_links_not_self_ck",
      sql`${table.parentPersonId} is null or ${table.parentPersonId} <> ${table.childPersonId}`,
    ),
  ],
);

export const partnerships = pgTable(
  "partnerships",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
    personAId: uuid("person_a_id").notNull().references(() => persons.id, { onDelete: "cascade" }),
    personBId: uuid("person_b_id").notNull().references(() => persons.id, { onDelete: "cascade" }),
    status: partnershipStatusEnum("status").notNull().default("unknown"),
    startDate: text("start_date"),
    startDatePrecision: datePrecisionEnum("start_date_precision"),
    startDateAbout: boolean("start_date_about").notNull().default(false),
    endDate: text("end_date"),
    endDatePrecision: datePrecisionEnum("end_date_precision"),
    endDateAbout: boolean("end_date_about").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("partnerships_family_person_a_idx").on(table.familyId, table.personAId),
    index("partnerships_family_person_b_idx").on(table.familyId, table.personBId),
    uniqueIndex("partnerships_pair_uq").on(table.familyId, table.personAId, table.personBId),
    check("partnerships_distinct_people_ck", sql`${table.personAId} <> ${table.personBId}`),
    check("partnerships_ordered_people_ck", sql`${table.personAId} < ${table.personBId}`),
    check(
      "partnerships_start_date_parts_ck",
      sql`(${table.startDate} is null) = (${table.startDatePrecision} is null)`,
    ),
    check(
      "partnerships_end_date_parts_ck",
      sql`(${table.endDate} is null) = (${table.endDatePrecision} is null)`,
    ),
  ],
);

export const invites = pgTable(
  "invites",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
    personId: uuid("person_id").references(() => persons.id, { onDelete: "cascade" }),
    invitedByUserId: uuid("invited_by_user_id").notNull().references(() => users.id),
    tokenHash: text("token_hash").notNull().unique(),
    status: inviteStatusEnum("status").notNull().default("pending"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("invites_family_status_idx").on(table.familyId, table.status)],
);

export const claimRequests = pgTable(
  "claim_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
    personId: uuid("person_id").notNull().references(() => persons.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    status: claimStatusEnum("status").notNull().default("pending"),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("claim_requests_family_status_idx").on(table.familyId, table.status),
    uniqueIndex("claim_requests_pending_person_user_uq")
      .on(table.personId, table.userId)
      .where(sql`${table.status} = 'pending'`),
  ],
);

export const posts = pgTable(
  "posts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    familyId: uuid("family_id").notNull().references(() => families.id, { onDelete: "cascade" }),
    authorUserId: uuid("author_user_id").notNull().references(() => users.id),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("posts_family_created_idx").on(table.familyId, table.createdAt)],
);

export const comments = pgTable(
  "comments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
    authorUserId: uuid("author_user_id").notNull().references(() => users.id),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("comments_post_created_idx").on(table.postId, table.createdAt)],
);

export const reactions = pgTable(
  "reactions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: reactionKindEnum("kind").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("reactions_post_user_uq").on(table.postId, table.userId),
    index("reactions_post_idx").on(table.postId),
  ],
);

export const refreshTokens = pgTable(
  "refresh_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    familyId: text("rotation_family_id").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    replacedByTokenHash: text("replaced_by_token_hash"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("refresh_tokens_user_idx").on(table.userId),
    index("refresh_tokens_rotation_family_idx").on(table.familyId),
  ],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    familyId: uuid("family_id").references(() => families.id, { onDelete: "set null" }),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id"),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("audit_log_family_created_idx").on(table.familyId, table.createdAt),
    index("audit_log_actor_created_idx").on(table.actorUserId, table.createdAt),
  ],
);

export const API_PAGE_SIZE = 50;
export const MAX_QUICK_ADD_ROWS = 100;
