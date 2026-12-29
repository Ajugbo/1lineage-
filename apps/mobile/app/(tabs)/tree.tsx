import { Link } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, Share, Text, TextInput, View } from "react-native";
import { useAuth } from "../../src/auth/context";
import { colors, styles } from "../../src/ui";

type Person = {
  id: string;
  livingStatus: string;
  isMinor: boolean;
  isUnknownIdentity: boolean;
  birthDate: string | null;
  birthDatePrecision: "year" | "month" | "day" | null;
  birthDateAbout: boolean;
  deathDate: string | null;
  deathDatePrecision: "year" | "month" | "day" | null;
  deathDateAbout: boolean;
  names: { id: string; value: string; kind: string; isPrimary: boolean; script: string | null }[];
};
type ParentLink = { parentPersonId: string | null; childPersonId: string };
type Partnership = { personAId: string; personBId: string };
type DerivedRelative = { relationType: string; personId: string; name: string };

function primaryName(person: Person) {
  return person.names.find((name) => name.isPrimary)?.value ?? person.names[0]?.value ?? "Unnamed relative";
}

function relationshipSummary(
  person: Person,
  people: Person[],
  parentLinks: ParentLink[],
  partnerships: Partnership[],
) {
  const parents = parentLinks
    .filter((link) => link.childPersonId === person.id)
    .map((link) => people.find((candidate) => candidate.id === link.parentPersonId))
    .map((parent) => (parent ? primaryName(parent) : "Unknown parent"));
  const children = parentLinks
    .filter((link) => link.parentPersonId === person.id)
    .map((link) => people.find((candidate) => candidate.id === link.childPersonId))
    .filter((child): child is Person => Boolean(child))
    .map(primaryName);
  const partners = partnerships
    .filter((link) => link.personAId === person.id || link.personBId === person.id)
    .map((link) => (link.personAId === person.id ? link.personBId : link.personAId))
    .map((partnerId) => people.find((candidate) => candidate.id === partnerId))
    .filter((partner): partner is Person => Boolean(partner))
    .map(primaryName);
  return [
    parents.length ? `Parents: ${parents.join(", ")}` : "",
    children.length ? `Children: ${children.join(", ")}` : "",
    partners.length ? `Partners: ${partners.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export default function TreeScreen() {
  const { familyId, request, refreshFamilies } = useAuth();
  const [people, setPeople] = useState<Person[]>([]);
  const [parentLinks, setParentLinks] = useState<ParentLink[]>([]);
  const [partnerships, setPartnerships] = useState<Partnership[]>([]);
  const [derivedRelatives, setDerivedRelatives] = useState<Record<string, DerivedRelative[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Person | null>(null);
  const [editedName, setEditedName] = useState("");

  const loadPeople = useCallback(async () => {
    if (!familyId) return;
    const response = await request(`/families/${familyId}/people`);
    if (!response.ok) throw new Error("Could not load family tree");
    const data = (await response.json()) as {
      people: Person[];
      parentLinks: ParentLink[];
      partnerships: Partnership[];
    };
    setPeople(data.people);
    setParentLinks(data.parentLinks);
    setPartnerships(data.partnerships);
  }, [familyId, request]);

  useEffect(() => {
    void loadPeople().catch((reason: unknown) =>
      setError(reason instanceof Error ? reason.message : "Could not load family tree"),
    );
  }, [loadPeople]);

  async function invite(person: Person) {
    if (!familyId) return;
    try {
      const response = await request(`/families/${familyId}/invites`, {
        method: "POST",
        body: JSON.stringify({ personId: person.id }),
      });
      if (!response.ok) throw new Error("Could not create an invitation");
      const data = (await response.json()) as { shareUrl: string };
      await Share.share({ message: `Join your family on 1Lineage: ${data.shareUrl}` });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create an invitation");
    }
  }

  async function showRelatives(personId: string) {
    if (!familyId) return;
    try {
      const response = await request(`/families/${familyId}/people/${personId}/relatives`);
      if (!response.ok) throw new Error("Could not load derived relatives");
      const data = (await response.json()) as { relatives: DerivedRelative[] };
      setDerivedRelatives((current) => ({ ...current, [personId]: data.relatives }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load derived relatives");
    }
  }

  async function saveEdit() {
    if (!familyId || !editing) return;
    try {
      const response = await request(`/families/${familyId}/people/${editing.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          names: editing.names.map((name) => ({
            value: name.isPrimary ? editedName : name.value,
            kind: name.kind,
            script: name.script ?? undefined,
            isPrimary: name.isPrimary,
          })),
          livingStatus: editing.livingStatus,
          isMinor: editing.isMinor,
          ...(editing.birthDate && editing.birthDatePrecision
            ? {
                birthDate: {
                  value: editing.birthDate,
                  precision: editing.birthDatePrecision,
                  about: editing.birthDateAbout,
                },
              }
            : {}),
          ...(editing.deathDate && editing.deathDatePrecision
            ? {
                deathDate: {
                  value: editing.deathDate,
                  precision: editing.deathDatePrecision,
                  about: editing.deathDateAbout,
                },
              }
            : {}),
        }),
      });
      if (!response.ok) throw new Error("Could not save this profile");
      setEditing(null);
      await loadPeople();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save this profile");
    }
  }

  if (!familyId) {
    return (
      <View style={styles.page}>
        <Text style={styles.title}>Family tree</Text>
        <Text style={styles.subtitle}>
          You do not have a family yet. If you have requested a profile claim, it will appear after a family member approves it.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void refreshFamilies().catch(() => setError("Could not refresh family access"))}
          style={styles.secondaryButton}
        >
          <Text style={styles.secondaryButtonText}>Check family access</Text>
        </Pressable>
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <View style={styles.content}>
        <Text style={styles.title}>Family tree</Text>
        <Text style={styles.subtitle}>Living profiles are visible only to approved family members.</Text>
        <Link href="/(tabs)/quick-add" asChild>
          <Pressable style={styles.button}>
            <Text style={styles.buttonText}>Quick add relatives</Text>
          </Pressable>
        </Link>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {people.map((person) => (
          <View key={person.id} style={styles.card}>
            <Text style={{ color: colors.ink, fontSize: 18, fontWeight: "700" }}>
              {person.isUnknownIdentity ? "Unknown parent" : primaryName(person)}
            </Text>
            <Text style={styles.subtitle}>
              {person.livingStatus}
              {person.isMinor ? " · minor details restricted" : ""}
            </Text>
            {relationshipSummary(person, people, parentLinks, partnerships) ? (
              <Text style={styles.subtitle}>
                {relationshipSummary(person, people, parentLinks, partnerships)}
              </Text>
            ) : null}
            {!person.isUnknownIdentity ? (
              <View style={{ flexDirection: "row", gap: 10, flexWrap: "wrap" }}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void showRelatives(person.id)}
                  style={styles.secondaryButton}
                >
                  <Text style={styles.secondaryButtonText}>Derived relatives</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setEditing(person);
                    setEditedName(primaryName(person));
                  }}
                  style={styles.secondaryButton}
                >
                  <Text style={styles.secondaryButtonText}>Edit</Text>
                </Pressable>
                {person.livingStatus === "living" ? (
                  <Pressable accessibilityRole="button" onPress={() => void invite(person)} style={styles.secondaryButton}>
                    <Text style={styles.secondaryButtonText}>Invite to claim</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
            {derivedRelatives[person.id]?.length ? (
              <Text style={styles.subtitle}>
                {derivedRelatives[person.id]
                  ?.map((relative) => `${relative.name} (${relative.relationType.replace("_", " ")})`)
                  .join(" · ")}
              </Text>
            ) : null}
          </View>
        ))}
        {editing ? (
          <View style={styles.card}>
            <Text style={styles.label}>Edit relative</Text>
            <TextInput value={editedName} onChangeText={setEditedName} style={styles.input} />
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Pressable accessibilityRole="button" onPress={() => void saveEdit()} style={styles.button}>
                <Text style={styles.buttonText}>Save</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setEditing(null)} style={styles.secondaryButton}>
                <Text style={styles.secondaryButtonText}>Cancel</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}
