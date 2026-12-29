import { Router } from "express";
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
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
  refreshTokens,
  users,
} from "../db/schema.js";
import { requireAuth, requireUserId } from "../middleware/auth.js";
import { HttpError } from "../lib/errors.js";

const router = Router();
router.use(requireAuth);

router.get("/", async (_req, res, next) => {
  try {
    const userId = requireUserId(res);
    const [user] = await db
      .select({ id: users.id, email: users.email, displayName: users.displayName, avatarUrl: users.avatarUrl })
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .limit(1);
    if (!user) throw new HttpError(404, "Account not found", "account_not_found");
    res.json({ user });
  } catch (error) {
    next(error);
  }
});

router.get("/export", async (_req, res, next) => {
  try {
    const userId = requireUserId(res);
    const [user] = await db
      .select({ id: users.id, email: users.email, displayName: users.displayName, createdAt: users.createdAt })
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .limit(1);
    if (!user) throw new HttpError(404, "Account not found", "account_not_found");

    const memberships = await db
      .select({ familyId: familyMembers.familyId, role: familyMembers.role })
      .from(familyMembers)
      .where(eq(familyMembers.userId, userId));
    const familyIds = memberships.map(({ familyId }) => familyId);
    const familiesExport = familyIds.length
      ? await Promise.all(
          familyIds.map(async (familyId) => {
            const [family] = await db.select().from(families).where(eq(families.id, familyId)).limit(1);
            const [people, names, parents, partnershipsForFamily, familyPosts, familyInvites, claims] =
              await Promise.all([
                db.select().from(persons).where(eq(persons.familyId, familyId)),
                db
                  .select({ personId: personNames.personId, kind: personNames.kind, value: personNames.value, script: personNames.script })
                  .from(personNames)
                  .innerJoin(persons, eq(persons.id, personNames.personId))
                  .where(eq(persons.familyId, familyId)),
                db.select().from(parentLinks).where(eq(parentLinks.familyId, familyId)),
                db.select().from(partnerships).where(eq(partnerships.familyId, familyId)),
                db.select().from(posts).where(eq(posts.familyId, familyId)),
                db.select().from(invites).where(eq(invites.familyId, familyId)),
                db.select().from(claimRequests).where(eq(claimRequests.familyId, familyId)),
              ]);
            const postIds = familyPosts.map(({ id }) => id);
            const [familyComments, familyReactions] = postIds.length
              ? await Promise.all([
                  db.select().from(comments).where(inArray(comments.postId, postIds)),
                  db.select().from(reactions).where(inArray(reactions.postId, postIds)),
                ])
              : [[], []];
            return {
              family,
              people,
              names,
              parentLinks: parents,
              partnerships: partnershipsForFamily,
              invites: familyInvites.map(
                ({ id, familyId, personId, invitedByUserId, status, expiresAt, createdAt }) => ({
                  id,
                  familyId,
                  personId,
                  invitedByUserId,
                  status,
                  expiresAt,
                  createdAt,
                }),
              ),
              claimRequests: claims,
              posts: familyPosts,
              comments: familyComments,
              reactions: familyReactions,
            };
          }),
        )
      : [];
    res.setHeader("Content-Disposition", 'attachment; filename="1lineage-account-export.json"');
    res.json({ exportedAt: new Date().toISOString(), user, memberships, families: familiesExport });
  } catch (error) {
    next(error);
  }
});

router.delete("/", async (_req, res, next) => {
  try {
    const userId = requireUserId(res);
    await db.transaction(async (tx) => {
      const memberships = await tx
        .select({ familyId: familyMembers.familyId, role: familyMembers.role })
        .from(familyMembers)
        .where(eq(familyMembers.userId, userId));

      for (const membership of memberships) {
        const remaining = await tx
          .select({ userId: familyMembers.userId, joinedAt: familyMembers.joinedAt })
          .from(familyMembers)
          .where(
            and(
              eq(familyMembers.familyId, membership.familyId),
              ne(familyMembers.userId, userId),
            ),
          )
          .orderBy(asc(familyMembers.joinedAt));
        const otherMembers = remaining.filter(({ userId: memberId }) => memberId !== userId);
        if (otherMembers.length === 0) {
          await tx.delete(families).where(eq(families.id, membership.familyId));
          continue;
        }
        if (membership.role === "owner") {
          const nextOwner = otherMembers[0];
          if (nextOwner) {
            await tx
              .update(familyMembers)
              .set({ role: "owner" })
              .where(
                and(
                  eq(familyMembers.familyId, membership.familyId),
                  eq(familyMembers.userId, nextOwner.userId),
                ),
              );
            await tx
              .update(families)
              .set({ createdByUserId: nextOwner.userId })
              .where(eq(families.id, membership.familyId));
          }
        }
        await tx
          .delete(familyMembers)
          .where(
            and(
              eq(familyMembers.familyId, membership.familyId),
              eq(familyMembers.userId, userId),
            ),
          );
      }

      await tx
        .update(persons)
        .set({ claimedByUserId: null })
        .where(eq(persons.claimedByUserId, userId));
      await tx
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
      await tx
        .update(claimRequests)
        .set({ status: "rejected", reviewedAt: new Date() })
        .where(and(eq(claimRequests.userId, userId), eq(claimRequests.status, "pending")));
      await tx.insert(auditLog).values({
        actorUserId: null,
        action: "account.deleted",
        entityType: "user",
        entityId: userId,
      });
      await tx
        .update(users)
        .set({
          googleSubject: `deleted:${userId}`,
          email: `deleted+${userId}@example.invalid`,
          displayName: "Deleted account",
          avatarUrl: null,
          deletedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(users.id, userId), isNull(users.deletedAt)));
    });
    res.clearCookie("lineage_refresh", { path: "/auth" });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

export default router;
