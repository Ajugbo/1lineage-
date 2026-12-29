import { jwtVerify } from "jose";
import type { NextFunction, Request, Response } from "express";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "../db/client.js";
import { familyMembers, users } from "../db/schema.js";
import { getEnv } from "../lib/env.js";
import { HttpError } from "../lib/errors.js";
import { canAccessFamily } from "../services/authorization.js";

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const authorization = req.header("authorization");
  const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : undefined;
  if (!token) {
    next(new HttpError(401, "A valid access token is required", "unauthenticated"));
    return;
  }

  const secret = new TextEncoder().encode(getEnv().AUTH_JWT_SECRET);
  let payload: Awaited<ReturnType<typeof jwtVerify>>["payload"];
  try {
    ({ payload } = await jwtVerify(token, secret));
  } catch {
    next(new HttpError(401, "A valid access token is required", "unauthenticated"));
    return;
  }
  if (typeof payload.sub !== "string") {
    next(new HttpError(401, "A valid access token is required", "unauthenticated"));
    return;
  }

  try {
    const [activeUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, payload.sub), isNull(users.deletedAt)))
      .limit(1);
    if (!activeUser) {
      next(new HttpError(401, "A valid access token is required", "unauthenticated"));
      return;
    }
    res.locals.userId = payload.sub;
    next();
  } catch (error) {
    next(error);
  }
}

export async function requireFamilyMember(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const familyParam = req.params.familyId;
  const familyId = typeof familyParam === "string" ? familyParam : undefined;
  const userId = res.locals.userId as string | undefined;
  if (!familyId || !userId) {
    next(new HttpError(404, "Family not found", "family_not_found"));
    return;
  }

  try {
    const [membership] = await db
      .select({ familyId: familyMembers.familyId, userId: familyMembers.userId })
      .from(familyMembers)
      .where(and(eq(familyMembers.familyId, familyId), eq(familyMembers.userId, userId)))
      .limit(1);
    if (!canAccessFamily(membership ? [membership] : [], familyId, userId)) {
      next(new HttpError(404, "Family not found", "family_not_found"));
      return;
    }
    res.locals.familyId = familyId;
    next();
  } catch (error) {
    next(error);
  }
}

export function requireUserId(res: Response) {
  const userId = res.locals.userId;
  if (typeof userId !== "string") {
    throw new HttpError(401, "A valid access token is required", "unauthenticated");
  }
  return userId;
}
