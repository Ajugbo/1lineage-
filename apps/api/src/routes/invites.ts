import { createHash } from "node:crypto";
import { Router } from "express";
import { and, eq, gt } from "drizzle-orm";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { db } from "../db/client.js";
import { claimRequests, invites, persons } from "../db/schema.js";
import { HttpError } from "../lib/errors.js";
import { requireAuth, requireUserId } from "../middleware/auth.js";

const router = Router();
const inviteTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{64}$/u);
const inviteLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});
const claimLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});

function hashInviteToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

router.get("/:token", inviteLimiter, async (req, res, next) => {
  try {
    const token = inviteTokenSchema.parse(req.params.token);
    const [invite] = await db
      .select({
        id: invites.id,
        status: invites.status,
        expiresAt: invites.expiresAt,
      })
      .from(invites)
      .where(eq(invites.tokenHash, hashInviteToken(token)))
      .limit(1);
    if (!invite || invite.status !== "pending" || invite.expiresAt <= new Date()) {
      throw new HttpError(404, "Invite not found or expired", "invite_not_found");
    }
    res.json({ available: true });
  } catch (error) {
    next(error);
  }
});

router.post("/:token/claim", inviteLimiter, claimLimiter, requireAuth, async (req, res, next) => {
  try {
    const userId = requireUserId(res);
    const token = inviteTokenSchema.parse(req.params.token);
    const result = await db.transaction(async (tx) => {
      const [invite] = await tx
        .select()
        .from(invites)
        .where(
          and(
            eq(invites.tokenHash, hashInviteToken(token)),
            eq(invites.status, "pending"),
            gt(invites.expiresAt, new Date()),
          ),
        )
        .limit(1)
        .for("update");
      if (!invite || !invite.personId) {
        throw new HttpError(404, "Invite not found or expired", "invite_not_found");
      }

      const [person] = await tx
        .select({
          id: persons.id,
          claimedByUserId: persons.claimedByUserId,
          livingStatus: persons.livingStatus,
        })
        .from(persons)
        .where(and(eq(persons.id, invite.personId), eq(persons.familyId, invite.familyId)))
        .limit(1);
      if (!person || person.claimedByUserId || person.livingStatus !== "living") {
        throw new HttpError(409, "This profile cannot be claimed", "claim_conflict");
      }
      const [existingClaim] = await tx
        .select({ id: persons.id })
        .from(persons)
        .where(
          and(
            eq(persons.familyId, invite.familyId),
            eq(persons.claimedByUserId, userId),
          ),
        )
        .limit(1);
      if (existingClaim) {
        throw new HttpError(409, "This account already has a profile in this family", "claim_conflict");
      }

      const [claim] = await tx
        .insert(claimRequests)
        .values({
          familyId: invite.familyId,
          personId: invite.personId,
          userId,
        })
        .onConflictDoNothing()
        .returning();
      if (!claim) {
        throw new HttpError(409, "A claim for this profile is already pending", "claim_pending");
      }

      await tx
        .update(invites)
        .set({ status: "accepted" })
        .where(eq(invites.id, invite.id));
      return { familyId: invite.familyId, claimId: claim.id };
    });
    res.status(202).json({ status: "pending_approval", ...result });
  } catch (error) {
    next(error);
  }
});

export default router;
