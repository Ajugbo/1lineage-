import { eq } from "drizzle-orm";
import { db, closeDb } from "../src/db/client.js";
import {
  familyMembers,
  families,
  parentLinks,
  partnerships,
  personNames,
  persons,
  users,
} from "../src/db/schema.js";

const generations = [
  { key: "amara", name: "Amara North", generation: 1 },
  { key: "eli", name: "Eli North", generation: 1 },
  { key: "maya", name: "Maya North", generation: 2 },
  { key: "lena", name: "Lena Vale", generation: 2 },
  { key: "sani", name: "Sani North", generation: 3 },
  { key: "ada", name: "Ada North", generation: 4 },
];

async function seed() {
  await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({
        googleSubject: "seed-1lineage-fictional-account",
        email: "seed@example.invalid",
        displayName: "Seed Family Admin",
      })
      .onConflictDoNothing()
      .returning();
    const existingUser =
      user ??
      (
        await tx
          .select()
          .from(users)
          .where(eq(users.googleSubject, "seed-1lineage-fictional-account"))
          .limit(1)
      )[0];
    if (!existingUser) throw new Error("Could not create seed account");

    const [existingFamily] = await tx
      .select({ id: families.id })
      .from(families)
      .where(eq(families.createdByUserId, existingUser.id))
      .limit(1);
    if (existingFamily) {
      console.info("The fictional four-generation seed already exists.");
      return;
    }

    const [family] = await tx
      .insert(families)
      .values({ name: "The North-Vale Family", createdByUserId: existingUser.id })
      .returning({ id: families.id });
    if (!family) throw new Error("Could not create seed family");
    await tx.insert(familyMembers).values({
      familyId: family.id,
      userId: existingUser.id,
      role: "owner",
    });

    const personIds = new Map<string, string>();
    for (const relative of generations) {
      const [person] = await tx
        .insert(persons)
        .values({
          familyId: family.id,
          livingStatus: relative.generation === 4 ? "living" : "deceased",
          isMinor: relative.generation === 4,
        })
        .returning({ id: persons.id });
      if (!person) throw new Error(`Could not create ${relative.name}`);
      personIds.set(relative.key, person.id);
      await tx.insert(personNames).values({
        personId: person.id,
        kind: "birth",
        value: relative.name,
        isPrimary: true,
      });
    }

    const edges = [
      ["amara", "maya"],
      ["eli", "maya"],
      ["maya", "sani"],
      ["lena", "sani"],
      ["sani", "ada"],
    ] as const;
    for (const [parentKey, childKey] of edges) {
      const parentPersonId = personIds.get(parentKey);
      const childPersonId = personIds.get(childKey);
      if (!parentPersonId || !childPersonId) throw new Error("Seed relationship target is missing");
      await tx.insert(parentLinks).values({
        familyId: family.id,
        parentPersonId,
        childPersonId,
        type: "biological",
      });
    }

    for (const pair of [
      ["amara", "eli"],
      ["maya", "lena"],
    ] as const) {
      const [personAId, personBId] = pair.map((key) => personIds.get(key)).sort();
      if (!personAId || !personBId) throw new Error("Seed partnership target is missing");
      await tx.insert(partnerships).values({
        familyId: family.id,
        personAId,
        personBId,
        status: "married",
      });
    }
  });
  console.info("Created a fictional four-generation family tree.");
}

try {
  await seed();
} finally {
  await closeDb();
}
