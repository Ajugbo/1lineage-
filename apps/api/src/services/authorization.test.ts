import { describe, expect, it } from "vitest";
import { canAccessFamily } from "./authorization.js";

describe("family authorization", () => {
  const memberships = [{ familyId: "family-1", userId: "member-1" }];

  it("only grants access for a matching family membership", () => {
    expect(canAccessFamily(memberships, "family-1", "member-1")).toBe(true);
    expect(canAccessFamily(memberships, "family-1", "outsider")).toBe(false);
    expect(canAccessFamily(memberships, "other-family", "member-1")).toBe(false);
  });
});
