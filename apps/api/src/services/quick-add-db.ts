import { eq } from "drizzle-orm";
import { sql } from "drizzle-orm";
import type { QuickAddInput } from "@1lineage/shared";
import { db } from "../db/client.js";
import {
  auditLog,
  parentLinks,
  personNames,
  persons,
  partnerships,
} from "../db/schema.js";
import { HttpError } from "../lib/errors.js";
import { buildQuickAddPlan, type ExistingName } from "./quick-add.js";
import { wouldCreateAncestorCycle, type ParentEdge } from "./relationships.js";

async function loadFamilyPeople(familyId: string) {
  const people = await db
    .select({ id: persons.id })
    .from(persons)
    .where(eq(persons.familyId, familyId));
  const names = await db
    .select({ personId: personNames.personId, value: personNames.value })
    .from(personNames)
    .innerJoin(persons, eq(persons.id, personNames.personId))
    .where(eq(persons.familyId, familyId));
  return {
    personIds: new Set(people.map(({ id }) => id)),
    names: names as ExistingName[],
  };
}

export async function previewQuickAdd(familyId: string, input: QuickAddInput) {
  const { personIds, names } = await loadFamilyPeople(familyId);
  const plan = buildQuickAddPlan(input.rows, personIds, names);
  return { possibleDuplicateKeys: plan.possibleDuplicateKeys };
}

export async function saveQuickAdd(
  familyId: string,
  userId: string,
  input: QuickAddInput,
) {
  const { personIds, names } = await loadFamilyPeople(familyId);
  const plan = buildQuickAddPlan(input.rows, personIds, names);
  if (plan.possibleDuplicateKeys.length > 0 && !input.confirmPossibleDuplicates) {
    throw new HttpError(409, "Review possible duplicates before saving", "possible_duplicates");
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${familyId}))`);
    const storedLinks = await tx
      .select({
        parentPersonId: parentLinks.parentPersonId,
        childPersonId: parentLinks.childPersonId,
        type: parentLinks.type,
        isUnknownParent: parentLinks.isUnknownParent,
      })
      .from(parentLinks)
      .where(eq(parentLinks.familyId, familyId));

    const edges: ParentEdge[] = storedLinks.flatMap((link) =>
      link.parentPersonId
        ? [{ parentId: link.parentPersonId, childId: link.childPersonId }]
        : [],
    );
    const linksByChild = new Map<string, typeof storedLinks>();
    for (const link of storedLinks) {
      const links = linksByChild.get(link.childPersonId) ?? [];
      links.push(link);
      linksByChild.set(link.childPersonId, links);
    }

    const newIds = new Map<string, string>();
    const added = [];
    const unknownParentByTarget = new Map<string, string>();

    async function addParentLink(
      parentId: string,
      childId: string,
      type: "biological" | "adoptive" | "step" | "guardian",
    ) {
      if (wouldCreateAncestorCycle(edges, parentId, childId)) {
        throw new HttpError(409, "This relationship would create an ancestor cycle", "ancestor_cycle");
      }
      await tx.insert(parentLinks).values({
        familyId,
        parentPersonId: parentId,
        childPersonId: childId,
        type,
      });
      edges.push({ parentId, childId });
      const links = linksByChild.get(childId) ?? [];
      links.push({
        parentPersonId: parentId,
        childPersonId: childId,
        type,
        isUnknownParent: false,
      });
      linksByChild.set(childId, links);
    }

    async function createUnknownParent(
      targetId: string,
      type: "biological" | "adoptive" | "step" | "guardian",
    ) {
      const existing = unknownParentByTarget.get(targetId);
      if (existing) return existing;
      const [person] = await tx
        .insert(persons)
        .values({
          familyId,
          isUnknownIdentity: true,
          livingStatus: "unknown",
        })
        .returning({ id: persons.id });
      if (!person) throw new Error("Could not create an unknown parent placeholder");
      await tx.insert(personNames).values({
        personId: person.id,
        kind: "other",
        value: "Unknown parent",
        isPrimary: true,
      });
      await addParentLink(person.id, targetId, type);
      unknownParentByTarget.set(targetId, person.id);
      return person.id;
    }

    for (const row of plan.rows) {
      const [person] = await tx
        .insert(persons)
        .values({
          familyId,
          livingStatus: row.livingStatus,
          isMinor: row.isMinor,
        })
        .returning({ id: persons.id });
      if (!person) throw new Error("Could not create a person");
      await tx.insert(personNames).values({
        personId: person.id,
        kind: "birth",
        value: row.name,
        isPrimary: true,
      });
      newIds.set(row.clientKey, person.id);
      added.push({ id: person.id, clientKey: row.clientKey, name: row.name });

      const targetId =
        row.target.kind === "existing"
          ? row.target.personId
          : newIds.get(row.target.clientKey);
      if (!targetId) throw new Error("Quick-add relationship target was not created");

      switch (row.relationship) {
        case "parent":
          await addParentLink(person.id, targetId, row.parentLinkType);
          break;
        case "child":
          await addParentLink(targetId, person.id, row.parentLinkType);
          break;
        case "sibling": {
          let knownParents = (linksByChild.get(targetId) ?? []).filter(
            (link) => link.parentPersonId,
          );
          if (knownParents.length === 0) {
            const placeholderId = await createUnknownParent(targetId, row.parentLinkType);
            knownParents = [
              {
                parentPersonId: placeholderId,
                childPersonId: targetId,
                type: row.parentLinkType,
                isUnknownParent: false,
              },
            ];
          }
          for (const link of knownParents) {
            if (link.parentPersonId) {
              await addParentLink(link.parentPersonId, person.id, link.type);
            }
          }
          break;
        }
        case "partner": {
          const [personAId, personBId] = [person.id, targetId].sort();
          if (!personAId || !personBId) throw new Error("Partnership people are missing");
          await tx.insert(partnerships).values({
            familyId,
            personAId,
            personBId,
            status: "unknown",
          });
          break;
        }
        case "other":
          break;
      }

      await tx.insert(auditLog).values({
        familyId,
        actorUserId: userId,
        action: "person.quick_added",
        entityType: "person",
        entityId: person.id,
      });
    }

    return added;
  });
}
