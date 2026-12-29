import { describe, expect, it } from "vitest";
import {
  approximateDateSchema,
  parentLinkInputSchema,
  partnershipInputSchema,
  quickAddRowSchema,
} from "./index.js";

describe("shared request schemas", () => {
  it("allows year-only approximate dates", () => {
    expect(
      approximateDateSchema.parse({ value: "1942-01-01", precision: "year", about: true }),
    ).toEqual({ value: "1942-01-01", precision: "year", about: true });
  });

  it("requires a relationship target for quick-add rows", () => {
    expect(
      quickAddRowSchema.safeParse({
        clientKey: "row-1",
        name: "Riley North",
        relationship: "child",
        relativeTo: "person-1",
      }).success,
    ).toBe(true);
    expect(
      quickAddRowSchema.safeParse({ clientKey: "row-2", name: "Riley North" }).success,
    ).toBe(false);
  });

  it("supports an explicitly unknown parent and a same-sex-neutral partnership", () => {
    expect(
      parentLinkInputSchema.safeParse({
        parentPersonId: null,
        childPersonId: "00000000-0000-4000-8000-000000000001",
        type: "biological",
        isUnknownParent: true,
      }).success,
    ).toBe(true);
    expect(
      partnershipInputSchema.safeParse({
        personAId: "00000000-0000-4000-8000-000000000001",
        personBId: "00000000-0000-4000-8000-000000000002",
        status: "partnered",
      }).success,
    ).toBe(true);
  });
});
