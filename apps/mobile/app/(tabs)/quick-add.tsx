import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { QuickAddRow } from "@1lineage/shared";
import { useAuth } from "../../src/auth/context";
import { colors, styles } from "../../src/ui";

type PersonChoice = { id: string; label: string };
type DraftRow = QuickAddRow;
const relationships: QuickAddRow["relationship"][] = ["parent", "child", "sibling", "partner", "other"];
const parentLinkTypes: QuickAddRow["parentLinkType"][] = ["biological", "adoptive", "step", "guardian"];

function pastedNames(value: string) {
  return value
    .split(/\r?\n/u)
    .map((name) => name.trim())
    .filter(Boolean);
}

export default function QuickAddScreen() {
  const router = useRouter();
  const { familyId, request } = useAuth();
  const [profileId, setProfileId] = useState<string | null>(null);
  const [people, setPeople] = useState<PersonChoice[]>([]);
  const [paste, setPaste] = useState("");
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [selectingIndex, setSelectingIndex] = useState<number | null>(null);
  const [previewReady, setPreviewReady] = useState(false);
  const [duplicates, setDuplicates] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadPeople = useCallback(async () => {
    if (!familyId) return;
    const [treeResponse, profileResponse] = await Promise.all([
      request(`/families/${familyId}/people`),
      request(`/families/${familyId}/profile`),
    ]);
    if (!treeResponse.ok || !profileResponse.ok) throw new Error("Could not load family members");
    const tree = (await treeResponse.json()) as {
      people: { id: string; names: { value: string; isPrimary: boolean }[]; isUnknownIdentity: boolean }[];
    };
    const profile = (await profileResponse.json()) as { personId: string };
    setProfileId(profile.personId);
    setPeople(
      tree.people.map((person) => ({
        id: person.id,
        label: person.isUnknownIdentity
          ? "Unknown parent"
          : person.names.find((name) => name.isPrimary)?.value ?? "Unnamed relative",
      })),
    );
  }, [familyId, request]);

  useEffect(() => {
    void loadPeople().catch((reason: unknown) =>
      setMessage(reason instanceof Error ? reason.message : "Could not load family members"),
    );
  }, [loadPeople]);

  function addPastedRows() {
    if (!profileId) {
      setMessage("Your profile is not available yet.");
      return;
    }
    const names = pastedNames(paste);
    const newRows = names.map((name, index) => ({
      clientKey: `row-${Date.now()}-${index}`,
      name,
      relationship: "child" as const,
      parentLinkType: "biological" as const,
      relativeTo: profileId,
      livingStatus: "unknown" as const,
      isMinor: false,
    }));
    setRows((current) => [...current, ...newRows]);
    setPaste("");
    setPreviewReady(false);
    setMessage(null);
  }

  function addBlankRow() {
    if (!profileId) return;
    setRows((current) => [
      ...current,
      {
        clientKey: `row-${Date.now()}-${current.length}`,
        name: "",
        relationship: "child",
        parentLinkType: "biological",
        relativeTo: profileId,
        livingStatus: "unknown",
        isMinor: false,
      },
    ]);
    setPreviewReady(false);
  }

  function updateRow(index: number, patch: Partial<DraftRow>) {
    setRows((current) => current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)));
    setPreviewReady(false);
    setDuplicates([]);
    setMessage(null);
  }

  async function preview() {
    if (!familyId) return;
    if (rows.some((row) => !row.name.trim())) {
      setMessage("Add a name to each row before previewing.");
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const response = await request(`/families/${familyId}/quick-add/preview`, {
        method: "POST",
        body: JSON.stringify({ rows }),
      });
      const result = (await response.json()) as { possibleDuplicateKeys?: string[]; message?: string };
      if (!response.ok) throw new Error(result.message ?? "Could not preview these relatives");
      setDuplicates(result.possibleDuplicateKeys ?? []);
      setPreviewReady(true);
      setMessage(
        result.possibleDuplicateKeys?.length
          ? `${result.possibleDuplicateKeys.length} row(s) look similar to a name already in the tree. Review before saving; no people will be merged.`
          : `${rows.length} relatives are ready to save.`,
      );
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Could not preview these relatives");
    } finally {
      setBusy(false);
    }
  }

  async function save(confirmPossibleDuplicates: boolean) {
    if (!familyId) return;
    setBusy(true);
    setMessage(null);
    try {
      const response = await request(`/families/${familyId}/quick-add`, {
        method: "POST",
        body: JSON.stringify({ rows, confirmPossibleDuplicates }),
      });
      const result = (await response.json()) as { message?: string };
      if (!response.ok) throw new Error(result.message ?? "Could not save relatives");
      router.replace("/(tabs)/tree");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Could not save relatives");
    } finally {
      setBusy(false);
    }
  }

  const choicesForRow =
    selectingIndex === null
      ? []
      : [
          ...people,
          ...rows.slice(0, selectingIndex).map((row) => ({ id: row.clientKey, label: row.name || "New relative" })),
        ];
  const selectedRow = selectingIndex === null ? null : rows[selectingIndex];
  const selectedTarget = selectedRow
    ? people.find((person) => person.id === selectedRow.relativeTo)?.label ??
      rows.find((row) => row.clientKey === selectedRow.relativeTo)?.name ??
      "Choose relative"
    : "";

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <View style={styles.content}>
        <Text style={styles.title}>Quick add relatives</Text>
        <Text style={styles.subtitle}>
          Paste one name per line, then set the relationship for each row. Rows can refer to an existing relative or an earlier row.
        </Text>
        <TextInput
          accessibilityLabel="Paste names, one per line"
          multiline
          numberOfLines={5}
          placeholder={"Ava Example\nNoah Example\nMina Example"}
          value={paste}
          onChangeText={setPaste}
          style={[styles.input, { minHeight: 110, textAlignVertical: "top" }]}
        />
        <Pressable accessibilityRole="button" onPress={addPastedRows} style={styles.button}>
          <Text style={styles.buttonText}>Add pasted names as rows</Text>
        </Pressable>
        {rows.map((row, index) => (
          <View key={row.clientKey} style={styles.card}>
            <Text style={styles.label}>Row {index + 1}</Text>
            {duplicates.includes(row.clientKey) ? (
              <Text style={styles.error}>Possible duplicate name. Review it manually; no automatic merge will occur.</Text>
            ) : null}
            <TextInput
              accessibilityLabel={`Relative name, row ${index + 1}`}
              placeholder="Name"
              value={row.name}
              onChangeText={(name) => updateRow(index, { name })}
              style={styles.input}
            />
            <Text style={styles.label}>Relationship to the selected relative</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
              {relationships.map((relationship) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: row.relationship === relationship }}
                  key={relationship}
                  onPress={() => updateRow(index, { relationship })}
                  style={[
                    styles.secondaryButton,
                    row.relationship === relationship ? { backgroundColor: colors.primary } : undefined,
                  ]}
                >
                  <Text
                    style={[
                      styles.secondaryButtonText,
                      row.relationship === relationship ? { color: "#FFFFFF" } : undefined,
                    ]}
                  >
                    {relationship}
                  </Text>
                </Pressable>
              ))}
            </View>
            {row.relationship === "parent" || row.relationship === "child" || row.relationship === "sibling" ? (
              <>
                <Text style={styles.label}>Parent link type</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
                  {parentLinkTypes.map((parentLinkType) => (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: row.parentLinkType === parentLinkType }}
                      key={parentLinkType}
                      onPress={() => updateRow(index, { parentLinkType })}
                      style={[
                        styles.secondaryButton,
                        row.parentLinkType === parentLinkType ? { backgroundColor: colors.primary } : undefined,
                      ]}
                    >
                      <Text
                        style={[
                          styles.secondaryButtonText,
                          row.parentLinkType === parentLinkType ? { color: "#FFFFFF" } : undefined,
                        ]}
                      >
                        {parentLinkType}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </>
            ) : null}
            <Pressable accessibilityRole="button" onPress={() => setSelectingIndex(index)} style={styles.secondaryButton}>
              <Text style={styles.secondaryButtonText}>Relative: {selectedTarget}</Text>
            </Pressable>
            <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: row.isMinor }}
                onPress={() => updateRow(index, { isMinor: !row.isMinor })}
              >
                <Text style={styles.subtitle}>{row.isMinor ? "[x]" : "[ ]"} Minor</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  updateRow(index, {
                    livingStatus:
                      row.livingStatus === "unknown"
                        ? "living"
                        : row.livingStatus === "living"
                          ? "deceased"
                          : "unknown",
                  })
                }
              >
                <Text style={styles.subtitle}>Status: {row.livingStatus}</Text>
              </Pressable>
            </View>
          </View>
        ))}
        <Pressable accessibilityRole="button" onPress={addBlankRow} style={styles.secondaryButton}>
          <Text style={styles.secondaryButtonText}>Add one row</Text>
        </Pressable>
        {rows.length ? (
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => void preview()} style={styles.button}>
            <Text style={styles.buttonText}>{busy ? "Working..." : "Preview all rows"}</Text>
          </Pressable>
        ) : null}
        {message ? <Text style={duplicates.length ? styles.error : styles.subtitle}>{message}</Text> : null}
        {previewReady && rows.length ? (
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void save(duplicates.length > 0)}
            style={styles.button}
          >
            <Text style={styles.buttonText}>
              {busy ? "Saving…" : `Save ${rows.length} relatives${duplicates.length ? " anyway" : ""}`}
            </Text>
          </Pressable>
        ) : null}
      </View>
      <Modal visible={selectingIndex !== null} transparent animationType="fade" onRequestClose={() => setSelectingIndex(null)}>
        <View style={{ flex: 1, justifyContent: "center", padding: 20, backgroundColor: "#0008" }}>
          <View style={[styles.card, { maxHeight: "80%" }]}>
            <Text style={styles.title}>Relative to whom?</Text>
            <ScrollView>
              {choicesForRow.map((choice) => (
                <Pressable
                  accessibilityRole="button"
                  key={choice.id}
                  onPress={() => {
                    if (selectingIndex !== null) updateRow(selectingIndex, { relativeTo: choice.id });
                    setSelectingIndex(null);
                  }}
                  style={styles.secondaryButton}
                >
                  <Text style={styles.secondaryButtonText}>{choice.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <Pressable accessibilityRole="button" onPress={() => setSelectingIndex(null)} style={styles.button}>
              <Text style={styles.buttonText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}
