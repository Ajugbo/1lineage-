import { createHash, randomBytes } from "node:crypto";
import { OAuth2Client } from "google-auth-library";
import { and, eq, isNull, sql } from "drizzle-orm";
import { SignJWT } from "jose";
import { Router } from "express";
import { z } from "zod";
import { db } from "../db/client.js";
import {
  claimRequests,
  familyMembers,
  families,
  invites,
  personNames,
  persons,
  refreshTokens,
  users,
} from "../db/schema.js";
import { getEnv } from "../lib/env.js";
import { HttpError } from "../lib/errors.js";

const router = Router();
const googleClient = new OAuth2Client();
const googleBodySchema = z.object({
  idToken: z.string().min(1),
  platform: z.enum(["web", "android", "ios"]),
  inviteToken: z.string().regex(/^[A-Za-z0-9_-]{64}$/u).optional(),
});
const refreshBodySchema = z.object({ refreshToken: z.string().min(32) });

function refreshTokenFromRequest(req: { cookies?: Record<string, string>; body: unknown }) {
  const cookie = req.cookies?.lineage_refresh;
  return cookie ?? refreshBodySchema.parse(req.body).refreshToken;
}

function refreshCookieOptions() {
  const production = getEnv().NODE_ENV === "production";
  return {
    httpOnly: true,
    secure: production,
    sameSite: production ? ("none" as const) : ("lax" as const),
    path: "/auth",
    maxAge: 30 * 24 * 60 * 60 * 1000,
  };
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function createAccessToken(userId: string) {
  const env = getEnv();
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(new TextEncoder().encode(env.AUTH_JWT_SECRET));
}

function clientIds() {
  const env = getEnv();
  return [
    env.GOOGLE_CLIENT_ID_WEB,
    env.GOOGLE_CLIENT_ID_ANDROID,
    env.GOOGLE_CLIENT_ID_IOS,
  ].filter((value): value is string => Boolean(value));
}

async function createRefreshToken(userId: string, rotationFamily = randomBytes(16).toString("hex")) {
  const token = randomBytes(48).toString("base64url");
  await db.insert(refreshTokens).values({
    userId,
    tokenHash: hashToken(token),
    familyId: rotationFamily,
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  });
  return { token, rotationFamily };
}

router.post("/google", async (req, res, next) => {
  try {
    const input = googleBodySchema.parse(req.body);
    const ticket = await googleClient.verifyIdToken({
      idToken: input.idToken,
      audience: clientIds(),
    });
    const payload = ticket.getPayload();
    if (!payload?.sub || !payload.email || payload.email_verified !== true) {
      throw new HttpError(401, "Google did not provide a verified account", "google_token_invalid");
    }

    const googleSubject = payload.sub;
    const email = payload.email;
    const displayName = payload.name?.trim() || payload.email;
    const user = await db.transaction(async (tx) => {
      const [storedUser] = await tx
        .insert(users)
        .values({
          googleSubject,
          email,
          displayName,
          avatarUrl: payload.picture ?? null,
        })
        .onConflictDoUpdate({
          target: users.googleSubject,
          set: {
            email,
            displayName,
            avatarUrl: payload.picture ?? null,
            updatedAt: new Date(),
          },
        })
        .returning();

      if (!storedUser) {
        throw new Error("Could not save Google account");
      }

      const [existingMembership] = await tx
        .select({ familyId: familyMembers.familyId })
        .from(familyMembers)
        .where(eq(familyMembers.userId, storedUser.id))
        .limit(1);
      if (input.inviteToken) {
        const [invite] = await tx
          .select()
          .from(invites)
          .where(
            and(
              eq(invites.tokenHash, hashToken(input.inviteToken)),
              eq(invites.status, "pending"),
              sql`${invites.expiresAt} > now()`,
            ),
          )
          .limit(1)
          .for("update");
        if (!invite?.personId) {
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
              eq(persons.claimedByUserId, storedUser.id),
            ),
          )
          .limit(1);
        if (existingClaim) {
          throw new HttpError(409, "This account already has a profile in this family", "claim_conflict");
        }
        const [claim] = await tx
          .insert(claimRequests)
          .values({ familyId: invite.familyId, personId: invite.personId, userId: storedUser.id })
          .onConflictDoNothing()
          .returning({ id: claimRequests.id });
        if (!claim) {
          throw new HttpError(409, "A claim for this profile is already pending", "claim_pending");
        }
        await tx.update(invites).set({ status: "accepted" }).where(eq(invites.id, invite.id));
      } else if (!existingMembership) {
        const [family] = await tx
          .insert(families)
          .values({ name: `${displayName}'s family`, createdByUserId: storedUser.id })
          .returning({ id: families.id });
        if (!family) throw new Error("Could not create family");

        await tx.insert(familyMembers).values({
          familyId: family.id,
          userId: storedUser.id,
          role: "owner",
        });
        const [person] = await tx
          .insert(persons)
          .values({
            familyId: family.id,
            claimedByUserId: storedUser.id,
            livingStatus: "living",
          })
          .returning({ id: persons.id });
        if (!person) throw new Error("Could not create profile");
        await tx.insert(personNames).values({
          personId: person.id,
          kind: "birth",
          value: displayName,
          isPrimary: true,
        });
      }
      return storedUser;
    });

    const accessToken = await createAccessToken(user.id);
    const refresh = await createRefreshToken(user.id);
    if (input.platform === "web") {
      res.cookie("lineage_refresh", refresh.token, refreshCookieOptions());
    }
    res.json({
      accessToken,
      ...(input.platform === "web" ? {} : { refreshToken: refresh.token }),
      user: { id: user.id, email: user.email, displayName: user.displayName },
    });
  } catch (error) {
    next(error);
  }
});

router.post("/refresh", async (req, res, next) => {
  try {
    const token = refreshTokenFromRequest(req);
    const tokenHash = hashToken(token);
    const rotated = await db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.tokenHash, tokenHash))
        .limit(1)
        .for("update");
      if (!current) return { ok: false as const, error: new HttpError(401, "Refresh token is invalid", "refresh_invalid") };

      if (current.revokedAt) {
        await tx
          .update(refreshTokens)
          .set({ revokedAt: new Date() })
          .where(eq(refreshTokens.familyId, current.familyId));
        return { ok: false as const, error: new HttpError(401, "Refresh token reuse detected", "refresh_reused") };
      }
      if (current.expiresAt <= new Date()) {
        return { ok: false as const, error: new HttpError(401, "Refresh token expired", "refresh_expired") };
      }

      const nextToken = randomBytes(48).toString("base64url");
      const nextHash = hashToken(nextToken);
      const [updated] = await tx
        .update(refreshTokens)
        .set({ revokedAt: new Date(), replacedByTokenHash: nextHash })
        .where(and(eq(refreshTokens.id, current.id), isNull(refreshTokens.revokedAt)))
        .returning({ id: refreshTokens.id });
      if (!updated) {
        return { ok: false as const, error: new HttpError(401, "Refresh token reuse detected", "refresh_reused") };
      }

      await tx.insert(refreshTokens).values({
        userId: current.userId,
        tokenHash: nextHash,
        familyId: current.familyId,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      });
      return { ok: true as const, userId: current.userId, token: nextToken };
    });

    if (!rotated.ok) throw rotated.error;
    const accessToken = await createAccessToken(rotated.userId);
    if (req.cookies?.lineage_refresh) {
      res.cookie("lineage_refresh", rotated.token, refreshCookieOptions());
      res.json({ accessToken });
    } else {
      res.json({ accessToken, refreshToken: rotated.token });
    }
  } catch (error) {
    next(error);
  }
});

router.post("/logout", async (req, res, next) => {
  try {
    const token = refreshTokenFromRequest(req);
    await db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.tokenHash, hashToken(token)), isNull(refreshTokens.revokedAt)));
    res.clearCookie("lineage_refresh", { path: "/auth" });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

export default router;
