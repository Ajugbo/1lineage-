import type { QuickAddRow } from "@1lineage/shared";

export interface ExistingName {
  personId: string;
  value: string;
}

export interface PlannedQuickAddRow extends QuickAddRow {
  target:
    | { kind: "existing"; personId: string }
    | { kind: "new"; clientKey: string };
}

export function normalizePersonName(value: string) {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .trim()
    .replace(/\s+/gu, " ")
    .toLocaleLowerCase();
}

export function buildQuickAddPlan(
  rows: QuickAddRow[],
  existingPersonIds: ReadonlySet<string>,
  existingNames: readonly ExistingName[],
) {
  const seenKeys = new Set<string>();
  const seenNames = new Map<string, string>();
  const nameToPeople = new Map<string, Set<string>>();

  for (const existing of existingNames) {
    const normalized = normalizePersonName(existing.value);
    const ids = nameToPeople.get(normalized) ?? new Set<string>();
    ids.add(existing.personId);
    nameToPeople.set(normalized, ids);
  }

  const planned: PlannedQuickAddRow[] = [];
  const possibleDuplicateKeys: string[] = [];
  for (const row of rows) {
    if (seenKeys.has(row.clientKey)) {
      throw new Error(`Duplicate quick-add row key: ${row.clientKey}`);
    }

    const target = seenKeys.has(row.relativeTo)
      ? { kind: "new" as const, clientKey: row.relativeTo }
      : existingPersonIds.has(row.relativeTo)
        ? { kind: "existing" as const, personId: row.relativeTo }
        : undefined;
    if (!target) {
      throw new Error(`Row ${row.clientKey} refers to an unknown or later person`);
    }

    const normalized = normalizePersonName(row.name);
    if (
      nameToPeople.has(normalized) ||
      seenNames.has(normalized)
    ) {
      possibleDuplicateKeys.push(row.clientKey);
    }
    seenNames.set(normalized, row.clientKey);
    planned.push({ ...row, target });
    seenKeys.add(row.clientKey);
  }

  return { rows: planned, possibleDuplicateKeys };
}

export function parsePastedNames(value: string) {
  return value
    .split(/\r?\n/u)
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name, index) => ({ clientKey: `paste-${index + 1}`, name }));
}
