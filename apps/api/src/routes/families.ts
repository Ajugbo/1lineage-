import { Router } from "express";
import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import {
  commentInputSchema,
  parentLinkInputSchema,
  partnershipInputSchema,
  personInputSchema,
  postInputSchema,
  quickAddSchema,
  reactionInputSchema,
} from "@1lineage/shared";
import { db } from "../db/client.js";
import {
  auditLog,
  claimRequests,
  comments,
  families,
  familyMembers,
  invites,
  parentLinks,
  partnerships,
  personNames,
  persons,
  posts,
  reactions,
  users,
} from "../db/schema.js";
import { requireAuth, requireFamilyMember, requireUserId } from "../middleware/auth.js";
import { HttpError } from "../lib/errors.js";
import { getEnv } from "../lib/env.js";
import { previewQuickAdd, saveQuickAdd } from "../services/quick-add-db.js";
import { wouldCreateAncestorCycle } from "../services/relationships.js";

const router = Router();
const profileSchema = z.object({ displayName: z.string().trim().min(1).max(200) });
const createInviteSchema = z.object({ personId: z.string().uuid() });
const inviteCreateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});

router.use("/:familyId", requireAuth, requireFamilyMember);

function familyIdFrom(res: Parameters<typeof requireUserId>[0]) {
  const familyId = res.locals.familyId;
  if (typeof familyId !== "string") {
    throw new HttpError(404, "Family not found", "family_not_found");
  }
  return familyId;
}

function dateColumns(date: z.infer<typeof personInputSchema>["birthDate"]) {
  return {
    value: date?.value ?? null,
    precision: date?.precision ?? null,
    about: date?.about ?? false,
  };
}

router.get("/", requireAuth, async (_req, res, next) => {
  try {
    const userId = requireUserId(res);
    const memberships = await db
      .select({
        id: families.id,
        name: families.name,
        role: familyMembers.role,
      })
      .from(familyMembers)
      .innerJoin(families, eq(families.id, familyMembers.familyId))
      .where(eq(familyMembers.userId, userId))
      .orderBy(desc(familyMembers.joinedAt));
    res.json({ families: memberships });
  } catch (error) {
    next(error);
  }
});

router.get("/:familyId/profile", async (_req, res, next) => {
  try {
    const userId = requireUserId(res);
    const familyId = familyIdFrom(res);
    const [profile] = await db
      .select({
        personId: persons.id,
        livingStatus: persons.livingStatus,
        isMinor: persons.isMinor,
        displayName: users.displayName,
        email: users.email,
      })
      .from(persons)
      .innerJoin(users, eq(users.id, persons.claimedByUserId))
      .where(and(eq(persons.familyId, familyId), eq(persons.claimedByUserId, userId)))
      .limit(1);
    if (!profile) throw new HttpError(404, "Profile not found", "profile_not_found");
    const names = await db
      .select()
      .from(personNames)
      .where(eq(personNames.personId, profile.personId))
      .orderBy(desc(personNames.isPrimary), asc(personNames.createdAt));
    res.json({ ...profile, names });
  } catch (error) {
    next(error);
  }
});

router.patch("/:familyId/profile", async (req, res, next) => {
  try {
    const userId = requireUserId(res);
    const familyId = familyIdFrom(res);
    const { displayName } = profileSchema.parse(req.body);
    const [profile] = await db
      .select({ id: persons.id })
      .from(persons)
      .where(and(eq(persons.familyId, familyId), eq(persons.claimedByUserId, userId)))
      .limit(1);
    if (!profile) throw new HttpError(404, "Profile not found", "profile_not_found");

    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ displayName, updatedAt: new Date() })
        .where(eq(users.id, userId));
      const [primaryName] = await tx
        .select({ id: personNames.id })
        .from(personNames)
        .where(and(eq(personNames.personId, profile.id), eq(personNames.isPrimary, true)))
        .limit(1);
      if (primaryName) {
        await tx
          .update(personNames)
          .set({ value: displayName })
          .where(eq(personNames.id, primaryName.id));
      } else {
        await tx.insert(personNames).values({
          personId: profile.id,
          kind: "birth",
          value: displayName,
          isPrimary: true,
        });
      }
    });
    res.json({ displayName });
  } catch (error) {
    next(error);
  }
});

router.get("/:familyId/people", async (_req, res, next) => {
  try {
    const familyId = familyIdFrom(res);
    const rows = await db
      .select({
        id: persons.id,
        livingStatus: persons.livingStatus,
        isUnknownIdentity: persons.isUnknownIdentity,
        isMinor: persons.isMinor,
        isPrivate: persons.isPrivate,
        birthDate: persons.birthDate,
        birthDatePrecision: persons.birthDatePrecision,
        birthDateAbout: persons.birthDateAbout,
        deathDate: persons.deathDate,
        deathDatePrecision: persons.deathDatePrecision,
        deathDateAbout: persons.deathDateAbout,
        nameId: personNames.id,
        name: personNames.value,
        nameKind: personNames.kind,
        script: personNames.script,
        isPrimary: personNames.isPrimary,
      })
      .from(persons)
      .leftJoin(personNames, eq(personNames.personId, persons.id))
      .where(eq(persons.familyId, familyId))
      .orderBy(desc(personNames.isPrimary), asc(personNames.value));

    const peopleById = new Map<string, {
      id: string;
      livingStatus: string;
      isUnknownIdentity: boolean;
      isMinor: boolean;
      isPrivate: boolean;
      birthDate: string | null;
      birthDatePrecision: string | null;
      birthDateAbout: boolean;
      deathDate: string | null;
      deathDatePrecision: string | null;
      deathDateAbout: boolean;
      names: { id: string; value: string; kind: string; script: string | null; isPrimary: boolean }[];
    }>();
    for (const row of rows) {
      let person = peopleById.get(row.id);
      if (!person) {
        person = {
          id: row.id,
          livingStatus: row.livingStatus,
          isUnknownIdentity: row.isUnknownIdentity,
          isMinor: row.isMinor,
          isPrivate: row.isPrivate,
          birthDate: row.isMinor ? null : row.birthDate,
          birthDatePrecision: row.isMinor ? null : row.birthDatePrecision,
          birthDateAbout: row.isMinor ? false : row.birthDateAbout,
          deathDate: row.isMinor ? null : row.deathDate,
          deathDatePrecision: row.isMinor ? null : row.deathDatePrecision,
          deathDateAbout: row.isMinor ? false : row.deathDateAbout,
          names: [],
        };
        peopleById.set(row.id, person);
      }
      if (row.nameId && row.name && row.nameKind) {
        person.names.push({
          id: row.nameId,
          value: row.name,
          kind: row.nameKind,
          script: row.script,
          isPrimary: row.isPrimary ?? false,
        });
      }
    }

    const [parents, partners] = await Promise.all([
      db.select().from(parentLinks).where(eq(parentLinks.familyId, familyId)),
      db.select().from(partnerships).where(eq(partnerships.familyId, familyId)),
    ]);
    res.json({ people: [...peopleById.values()], parentLinks: parents, partnerships: partners });
  } catch (error) {
    next(error);
  }
});

router.get("/:familyId/people/:personId/relatives", async (req, res, next) => {
  try {
    const familyId = familyIdFrom(res);
    const personId = z.string().uuid().parse(req.params.personId);
    const [person] = await db
      .select({ id: persons.id })
      .from(persons)
      .where(and(eq(persons.id, personId), eq(persons.familyId, familyId)))
      .limit(1);
    if (!person) throw new HttpError(404, "Person not found", "person_not_found");

    const result = await db.execute(sql`
      WITH RECURSIVE
      ancestors(relative_id) AS (
        SELECT link.parent_person_id
        FROM parent_links link
        WHERE link.family_id = ${familyId}::uuid
          AND link.child_person_id = ${personId}::uuid
          AND link.parent_person_id IS NOT NULL
        UNION
        SELECT link.parent_person_id
        FROM ancestors
        JOIN parent_links link
          ON link.family_id = ${familyId}::uuid
         AND link.child_person_id = ancestors.relative_id
        WHERE link.parent_person_id IS NOT NULL
      ),
      descendants(relative_id) AS (
        SELECT link.child_person_id
        FROM parent_links link
        WHERE link.family_id = ${familyId}::uuid
          AND link.parent_person_id = ${personId}::uuid
        UNION
        SELECT link.child_person_id
        FROM descendants
        JOIN parent_links link
          ON link.family_id = ${familyId}::uuid
         AND link.parent_person_id = descendants.relative_id
      ),
      partners(relative_id) AS (
        SELECT CASE
          WHEN partnership.person_a_id = ${personId}::uuid THEN partnership.person_b_id
          ELSE partnership.person_a_id
        END
        FROM partnerships partnership
        WHERE partnership.family_id = ${familyId}::uuid
          AND ${personId}::uuid IN (partnership.person_a_id, partnership.person_b_id)
      ),
      kinship(relation_type, relative_id) AS (
        SELECT 'ancestor', relative_id FROM ancestors
        UNION ALL
        SELECT 'descendant', relative_id FROM descendants
        UNION ALL
        SELECT 'sibling', other_link.child_person_id
        FROM parent_links my_link
        JOIN parent_links other_link
          ON other_link.family_id = my_link.family_id
         AND other_link.parent_person_id = my_link.parent_person_id
        WHERE my_link.family_id = ${familyId}::uuid
          AND my_link.child_person_id = ${personId}::uuid
          AND my_link.parent_person_id IS NOT NULL
          AND other_link.child_person_id <> ${personId}::uuid
        UNION ALL
        SELECT 'cousin', cousin.id
        FROM persons cousin
        JOIN parent_links cousin_parent
          ON cousin_parent.family_id = ${familyId}::uuid
         AND cousin_parent.child_person_id = cousin.id
         AND cousin_parent.parent_person_id IS NOT NULL
        JOIN parent_links cousin_grandparent
          ON cousin_grandparent.family_id = ${familyId}::uuid
         AND cousin_grandparent.child_person_id = cousin_parent.parent_person_id
         AND cousin_grandparent.parent_person_id IS NOT NULL
        JOIN parent_links my_parent
          ON my_parent.family_id = ${familyId}::uuid
         AND my_parent.child_person_id = ${personId}::uuid
         AND my_parent.parent_person_id IS NOT NULL
        JOIN parent_links my_grandparent
          ON my_grandparent.family_id = ${familyId}::uuid
         AND my_grandparent.child_person_id = my_parent.parent_person_id
         AND my_grandparent.parent_person_id = cousin_grandparent.parent_person_id
        WHERE cousin.family_id = ${familyId}::uuid
          AND cousin.id <> ${personId}::uuid
          AND NOT EXISTS (
            SELECT 1 FROM parent_links shared_parent
            WHERE shared_parent.family_id = ${familyId}::uuid
              AND shared_parent.child_person_id = ${personId}::uuid
              AND shared_parent.parent_person_id = cousin_parent.parent_person_id
          )
        UNION ALL
        SELECT 'partner', partners.relative_id FROM partners
        UNION ALL
        SELECT 'in_law', link.parent_person_id
        FROM partners
        JOIN parent_links link
          ON link.family_id = ${familyId}::uuid
         AND link.child_person_id = partners.relative_id
        WHERE link.parent_person_id IS NOT NULL
      )
      SELECT DISTINCT
        kinship.relation_type AS "relationType",
        person.id AS "personId",
        COALESCE(name.value, 'Unknown relative') AS name,
        person.is_minor AS "isMinor",
        person.is_private AS "isPrivate"
      FROM kinship
      JOIN persons person
        ON person.id = kinship.relative_id
       AND person.family_id = ${familyId}::uuid
      LEFT JOIN LATERAL (
        SELECT value
        FROM person_names
        WHERE person_names.person_id = person.id
        ORDER BY person_names.is_primary DESC, person_names.created_at
        LIMIT 1
      ) name ON TRUE
      WHERE kinship.relative_id <> ${personId}::uuid
      ORDER BY kinship.relation_type, name
    `);
    res.json({ relatives: result.rows });
  } catch (error) {
    next(error);
  }
});

router.post("/:familyId/people", async (req, res, next) => {
  try {
    const familyId = familyIdFrom(res);
    const userId = requireUserId(res);
    const input = personInputSchema.parse(req.body);
    const birthDate = dateColumns(input.birthDate);
    const deathDate = dateColumns(input.deathDate);
    const person = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(persons)
        .values({
          familyId,
          livingStatus: input.livingStatus,
          isMinor: input.isMinor,
          birthDate: birthDate.value,
          birthDatePrecision: birthDate.precision,
          birthDateAbout: birthDate.about,
          deathDate: deathDate.value,
          deathDatePrecision: deathDate.precision,
          deathDateAbout: deathDate.about,
        })
        .returning();
      if (!created) throw new Error("Could not create person");
      await tx.insert(personNames).values(
        input.names.map((name) => ({
          personId: created.id,
          kind: name.kind,
          value: name.value,
          script: name.script,
          isPrimary: name.isPrimary,
        })),
      );
      await tx.insert(auditLog).values({
        familyId,
        actorUserId: userId,
        action: "person.created",
        entityType: "person",
        entityId: created.id,
      });
      return created;
    });
    res.status(201).json({ person });
  } catch (error) {
    next(error);
  }
});

router.post("/:familyId/relationships/parent", async (req, res, next) => {
  try {
    const familyId = familyIdFrom(res);
    const userId = requireUserId(res);
    const input = parentLinkInputSchema.parse(req.body);
    const link = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${familyId}))`);
      const personIds = input.parentPersonId
        ? [input.parentPersonId, input.childPersonId]
        : [input.childPersonId];
      const inFamily = await tx
        .select({ id: persons.id })
        .from(persons)
        .where(and(eq(persons.familyId, familyId), inArray(persons.id, personIds)));
      if (inFamily.length !== personIds.length) {
        throw new HttpError(404, "Person not found", "person_not_found");
      }

      if (input.parentPersonId) {
        const stored = await tx
          .select({
            parentPersonId: parentLinks.parentPersonId,
            childPersonId: parentLinks.childPersonId,
          })
          .from(parentLinks)
          .where(eq(parentLinks.familyId, familyId));
        const edges = stored.flatMap((edge) =>
          edge.parentPersonId
            ? [{ parentId: edge.parentPersonId, childId: edge.childPersonId }]
            : [],
        );
        if (wouldCreateAncestorCycle(edges, input.parentPersonId, input.childPersonId)) {
          throw new HttpError(409, "This relationship would create an ancestor cycle", "ancestor_cycle");
        }
      }
      const [created] = await tx
        .insert(parentLinks)
        .values({ ...input, familyId })
        .onConflictDoNothing()
        .returning();
      if (!created) {
        throw new HttpError(409, "This parent relationship already exists", "relationship_exists");
      }
      await tx.insert(auditLog).values({
        familyId,
        actorUserId: userId,
        action: "parent_link.created",
        entityType: "parent_link",
        entityId: created.id,
      });
      return created;
    });
    res.status(201).json({ relationship: link });
  } catch (error) {
    next(error);
  }
});

router.post("/:familyId/relationships/partnership", async (req, res, next) => {
  try {
    const familyId = familyIdFrom(res);
    const userId = requireUserId(res);
    const input = partnershipInputSchema.parse(req.body);
    if (input.personAId === input.personBId) {
      throw new HttpError(400, "A person cannot partner with themselves", "invalid_partnership");
    }
    const ids = [input.personAId, input.personBId];
    const inFamily = await db
      .select({ id: persons.id })
      .from(persons)
      .where(and(eq(persons.familyId, familyId), inArray(persons.id, ids)));
    if (inFamily.length !== 2) throw new HttpError(404, "Person not found", "person_not_found");
    const [personAId, personBId] = ids.sort();
    if (!personAId || !personBId) throw new Error("Partnership people are missing");
    const partnership = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(partnerships)
        .values({
          familyId,
          personAId,
          personBId,
          status: input.status,
          startDate: input.startDate?.value ?? null,
          startDatePrecision: input.startDate?.precision ?? null,
          startDateAbout: input.startDate?.about ?? false,
          endDate: input.endDate?.value ?? null,
          endDatePrecision: input.endDate?.precision ?? null,
          endDateAbout: input.endDate?.about ?? false,
        })
        .onConflictDoNothing()
        .returning();
      if (!created) {
        throw new HttpError(409, "This partnership already exists", "partnership_exists");
      }
      await tx.insert(auditLog).values({
        familyId,
        actorUserId: userId,
        action: "partnership.created",
        entityType: "partnership",
        entityId: created.id,
      });
      return created;
    });
    res.status(201).json({ partnership });
  } catch (error) {
    next(error);
  }
});

router.patch("/:familyId/people/:personId", async (req, res, next) => {
  try {
    const familyId = familyIdFrom(res);
    const userId = requireUserId(res);
    const personId = z.string().uuid().parse(req.params.personId);
    const input = personInputSchema.parse(req.body);
    const birthDate = dateColumns(input.birthDate);
    const deathDate = dateColumns(input.deathDate);
    const updated = await db.transaction(async (tx) => {
      const [person] = await tx
        .update(persons)
        .set({
          livingStatus: input.livingStatus,
          isMinor: input.isMinor,
          birthDate: birthDate.value,
          birthDatePrecision: birthDate.precision,
          birthDateAbout: birthDate.about,
          deathDate: deathDate.value,
          deathDatePrecision: deathDate.precision,
          deathDateAbout: deathDate.about,
          updatedAt: new Date(),
        })
        .where(and(eq(persons.id, personId), eq(persons.familyId, familyId)))
        .returning();
      if (!person) throw new HttpError(404, "Person not found", "person_not_found");
      await tx.delete(personNames).where(eq(personNames.personId, personId));
      await tx.insert(personNames).values(
        input.names.map((name) => ({
          personId,
          kind: name.kind,
          value: name.value,
          script: name.script,
          isPrimary: name.isPrimary,
        })),
      );
      await tx.insert(auditLog).values({
        familyId,
        actorUserId: userId,
        action: "person.updated",
        entityType: "person",
        entityId: personId,
      });
      return person;
    });
    res.json({ person: updated });
  } catch (error) {
    next(error);
  }
});

router.post("/:familyId/quick-add/preview", async (req, res, next) => {
  try {
    const familyId = familyIdFrom(res);
    const input = quickAddSchema.parse(req.body);
    res.json(await previewQuickAdd(familyId, input));
  } catch (error) {
    next(error);
  }
});

router.post("/:familyId/quick-add", async (req, res, next) => {
  try {
    const familyId = familyIdFrom(res);
    const userId = requireUserId(res);
    const input = quickAddSchema.parse(req.body);
    const people = await saveQuickAdd(familyId, userId, input);
    res.status(201).json({ people });
  } catch (error) {
    next(error);
  }
});

router.post("/:familyId/invites", inviteCreateLimiter, async (req, res, next) => {
  try {
    const familyId = familyIdFrom(res);
    const userId = requireUserId(res);
    const { personId } = createInviteSchema.parse(req.body);
    const token = randomBytes(48).toString("base64url");
    await db.transaction(async (tx) => {
      const [person] = await tx
        .select({
          id: persons.id,
          livingStatus: persons.livingStatus,
          claimedByUserId: persons.claimedByUserId,
        })
        .from(persons)
        .where(and(eq(persons.id, personId), eq(persons.familyId, familyId)))
        .limit(1)
        .for("update");
      if (!person) throw new HttpError(404, "Person not found", "person_not_found");
      if (person.livingStatus !== "living" || person.claimedByUserId) {
        throw new HttpError(409, "Only an unclaimed living profile can be invited", "invite_not_allowed");
      }
      const [invite] = await tx
        .insert(invites)
        .values({
          familyId,
          personId,
          invitedByUserId: userId,
          tokenHash: createHash("sha256").update(token).digest("hex"),
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        })
        .returning({ id: invites.id });
      if (!invite) throw new Error("Could not create an invitation");
    });
    res.status(201).json({ shareUrl: `${getEnv().WEB_ORIGIN}/invite/${token}` });
  } catch (error) {
    next(error);
  }
});

router.get("/:familyId/posts", async (req, res, next) => {
  try {
    const familyId = familyIdFrom(res);
    const feed = await db
      .select({
        id: posts.id,
        body: posts.body,
        createdAt: posts.createdAt,
        authorUserId: posts.authorUserId,
        authorName: users.displayName,
      })
      .from(posts)
      .innerJoin(users, eq(users.id, posts.authorUserId))
      .where(eq(posts.familyId, familyId))
      .orderBy(desc(posts.createdAt))
      .limit(50);
    const postIds = feed.map(({ id }) => id);
    const [allComments, allReactions] = postIds.length
      ? await Promise.all([
          db
            .select({
              id: comments.id,
              postId: comments.postId,
              body: comments.body,
              createdAt: comments.createdAt,
              authorUserId: comments.authorUserId,
              authorName: users.displayName,
            })
            .from(comments)
            .innerJoin(users, eq(users.id, comments.authorUserId))
            .where(inArray(comments.postId, postIds))
            .orderBy(asc(comments.createdAt)),
          db.select().from(reactions).where(inArray(reactions.postId, postIds)),
        ])
      : [[], []];
    res.json({ posts: feed, comments: allComments, reactions: allReactions });
  } catch (error) {
    next(error);
  }
});

router.post("/:familyId/posts", async (req, res, next) => {
  try {
    const familyId = familyIdFrom(res);
    const userId = requireUserId(res);
    const { body } = postInputSchema.parse(req.body);
    const [post] = await db
      .insert(posts)
      .values({ familyId, authorUserId: userId, body })
      .returning();
    res.status(201).json({ post });
  } catch (error) {
    next(error);
  }
});

router.post("/:familyId/posts/:postId/comments", async (req, res, next) => {
  try {
    const familyId = familyIdFrom(res);
    const userId = requireUserId(res);
    const postId = z.string().uuid().parse(req.params.postId);
    const { body } = commentInputSchema.parse(req.body);
    const [post] = await db
      .select({ id: posts.id })
      .from(posts)
      .where(and(eq(posts.id, postId), eq(posts.familyId, familyId)))
      .limit(1);
    if (!post) throw new HttpError(404, "Post not found", "post_not_found");
    const [comment] = await db
      .insert(comments)
      .values({ postId, authorUserId: userId, body })
      .returning();
    res.status(201).json({ comment });
  } catch (error) {
    next(error);
  }
});

router.put("/:familyId/posts/:postId/reaction", async (req, res, next) => {
  try {
    const familyId = familyIdFrom(res);
    const userId = requireUserId(res);
    const postId = z.string().uuid().parse(req.params.postId);
    const { kind } = reactionInputSchema.parse(req.body);
    const [post] = await db
      .select({ id: posts.id })
      .from(posts)
      .where(and(eq(posts.id, postId), eq(posts.familyId, familyId)))
      .limit(1);
    if (!post) throw new HttpError(404, "Post not found", "post_not_found");
    const [reaction] = await db
      .insert(reactions)
      .values({ postId, userId, kind })
      .onConflictDoUpdate({
        target: [reactions.postId, reactions.userId],
        set: { kind },
      })
      .returning();
    res.json({ reaction });
  } catch (error) {
    next(error);
  }
});

router.delete("/:familyId/posts/:postId/reaction", async (req, res, next) => {
  try {
    const familyId = familyIdFrom(res);
    const userId = requireUserId(res);
    const postId = z.string().uuid().parse(req.params.postId);
    const [post] = await db
      .select({ id: posts.id })
      .from(posts)
      .where(and(eq(posts.id, postId), eq(posts.familyId, familyId)))
      .limit(1);
    if (!post) throw new HttpError(404, "Post not found", "post_not_found");
    await db
      .delete(reactions)
      .where(and(eq(reactions.postId, postId), eq(reactions.userId, userId)));
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.patch("/:familyId/claims/:claimId", async (req, res, next) => {
  try {
    const familyId = familyIdFrom(res);
    const userId = requireUserId(res);
    const claimId = z.string().uuid().parse(req.params.claimId);
    const { status } = z.object({ status: z.enum(["approved", "rejected"]) }).parse(req.body);
    const result = await db.transaction(async (tx) => {
      const [claim] = await tx
        .select()
        .from(claimRequests)
        .where(and(eq(claimRequests.id, claimId), eq(claimRequests.familyId, familyId)))
        .limit(1)
        .for("update");
      if (!claim || claim.status !== "pending" || claim.userId === userId) {
        throw new HttpError(404, "Pending claim not found", "claim_not_found");
      }
      if (status === "approved") {
        const [claimingUser] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, claim.userId), isNull(users.deletedAt)))
          .limit(1);
        if (!claimingUser) {
          throw new HttpError(409, "This account is no longer active", "claim_conflict");
        }
        const [existingProfile] = await tx
          .select({ id: persons.id })
          .from(persons)
          .where(
            and(
              eq(persons.familyId, familyId),
              eq(persons.claimedByUserId, claim.userId),
            ),
          )
          .limit(1);
        if (existingProfile) {
          throw new HttpError(409, "This account already has a profile in this family", "claim_conflict");
        }
        const [person] = await tx
          .update(persons)
          .set({ claimedByUserId: claim.userId, livingStatus: "living" })
          .where(
            and(
              eq(persons.id, claim.personId),
              eq(persons.familyId, familyId),
              isNull(persons.claimedByUserId),
            ),
          )
          .returning({ id: persons.id });
        if (!person) throw new HttpError(409, "Profile has already been claimed", "claim_conflict");
        await tx
          .insert(familyMembers)
          .values({ familyId, userId: claim.userId })
          .onConflictDoNothing();
      }
      const [updatedClaim] = await tx
        .update(claimRequests)
        .set({ status, reviewedByUserId: userId, reviewedAt: new Date() })
        .where(eq(claimRequests.id, claim.id))
        .returning();
      await tx.insert(auditLog).values({
        familyId,
        actorUserId: userId,
        action: `claim.${status}`,
        entityType: "claim_request",
        entityId: claim.id,
      });
      return updatedClaim;
    });
    res.json({ claim: result });
  } catch (error) {
    next(error);
  }
});

router.get("/:familyId/claims", async (_req, res, next) => {
  try {
    const familyId = familyIdFrom(res);
    const pendingClaims = await db
      .select({
        id: claimRequests.id,
        personId: claimRequests.personId,
        claimantUserId: claimRequests.userId,
        createdAt: claimRequests.createdAt,
        claimantName: users.displayName,
        personName: personNames.value,
      })
      .from(claimRequests)
      .innerJoin(users, eq(users.id, claimRequests.userId))
      .leftJoin(
        personNames,
        and(eq(personNames.personId, claimRequests.personId), eq(personNames.isPrimary, true)),
      )
      .where(and(eq(claimRequests.familyId, familyId), eq(claimRequests.status, "pending")))
      .orderBy(asc(claimRequests.createdAt));
    res.json({ claims: pendingClaims });
  } catch (error) {
    next(error);
  }
});

export default router;
