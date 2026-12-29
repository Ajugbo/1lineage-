import { describe, expect, it } from "vitest";
import { wouldCreateAncestorCycle } from "./relationships.js";

describe("parent relationship rules", () => {
  const edges = [
    { parentId: "grandparent", childId: "parent" },
    { parentId: "parent", childId: "child" },
  ];

  it("allows unrelated people and descendants", () => {
    expect(wouldCreateAncestorCycle(edges, "other", "child")).toBe(false);
    expect(wouldCreateAncestorCycle(edges, "parent", "grandchild")).toBe(false);
  });

  it("rejects self-parenting and any edge that makes an ancestor its own descendant", () => {
    expect(wouldCreateAncestorCycle(edges, "child", "parent")).toBe(true);
    expect(wouldCreateAncestorCycle(edges, "child", "grandparent")).toBe(true);
    expect(wouldCreateAncestorCycle(edges, "parent", "parent")).toBe(true);
  });
});
