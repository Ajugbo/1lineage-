import { describe, expect, it } from "vitest";
import type { QuickAddRow } from "@1lineage/shared";
import { buildQuickAddPlan, parsePastedNames } from "./quick-add.js";

const row = (clientKey: string, name: string, relativeTo: string): QuickAddRow => ({
  clientKey,
  name,
  relationship: "child",
  parentLinkType: "biological",
  relativeTo,
  livingStatus: "unknown",
  isMinor: false,
});

describe("quick add", () => {
  it("resolves rows against existing people and earlier rows", () => {
    const plan = buildQuickAddPlan(
      [row("new-parent", "Alex", "existing-person"), row("new-child", "Sam", "new-parent")],
      new Set(["existing-person"]),
      [],
    );
    expect(plan.rows[1]?.target).toEqual({ kind: "new", clientKey: "new-parent" });
  });

  it("rejects forward references and flags likely duplicates without merging", () => {
    expect(() =>
      buildQuickAddPlan([row("first", "Alex", "later"), row("later", "Sam", "first")], new Set(), []),
    ).toThrow(/unknown or later/u);

    const plan = buildQuickAddPlan(
      [row("first", "Alex", "existing"), row("second", " alex ", "first")],
      new Set(["existing"]),
      [{ personId: "old-person", value: "Álex" }],
    );
    expect(plan.possibleDuplicateKeys).toEqual(["first", "second"]);
    expect(plan.rows).toHaveLength(2);
  });

  it("splits pasted names into non-empty rows", () => {
    expect(parsePastedNames("Ada\n\nGrace\r\n  Katherine ")).toEqual([
      { clientKey: "paste-1", name: "Ada" },
      { clientKey: "paste-2", name: "Grace" },
      { clientKey: "paste-3", name: "Katherine" },
    ]);
  });
});
