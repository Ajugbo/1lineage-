import { z } from "zod";

export const precisionSchema = z.enum(["year", "month", "day"]);
export const approximateDateSchema = z.object({
  value: z.iso.date(),
  precision: precisionSchema,
  about: z.boolean().default(false),
});

export const relationshipTypeSchema = z.enum([
  "biological",
  "adoptive",
  "step",
  "guardian",
]);

export const relativeRelationshipSchema = z.enum([
  "parent",
  "child",
  "sibling",
  "partner",
  "other",
]);

export const parentLinkInputSchema = z
  .object({
    parentPersonId: z.string().uuid().nullable(),
    childPersonId: z.string().uuid(),
    type: relationshipTypeSchema,
    isUnknownParent: z.boolean().default(false),
  })
  .refine(
    (input) =>
      (input.parentPersonId === null && input.isUnknownParent) ||
      (input.parentPersonId !== null && !input.isUnknownParent),
    "An unknown parent must not have a person ID",
  );

export const partnershipInputSchema = z.object({
  personAId: z.string().uuid(),
  personBId: z.string().uuid(),
  status: z.enum(["married", "partnered", "separated", "divorced", "unknown"]).default("unknown"),
  startDate: approximateDateSchema.optional(),
  endDate: approximateDateSchema.optional(),
});

export const personNameSchema = z.object({
  value: z.string().trim().min(1).max(200),
  kind: z.enum(["birth", "married", "clan", "nickname", "other"]),
  script: z.string().trim().max(40).optional(),
  isPrimary: z.boolean().default(false),
});

export const personInputSchema = z
  .object({
    names: z.array(personNameSchema).min(1).max(20),
    livingStatus: z.enum(["living", "deceased", "unknown"]).default("unknown"),
    isMinor: z.boolean().default(false),
    birthDate: approximateDateSchema.optional(),
    deathDate: approximateDateSchema.optional(),
  })
  .superRefine((input, context) => {
    if (input.names.filter((name) => name.isPrimary).length !== 1) {
      context.addIssue({
        code: "custom",
        path: ["names"],
        message: "Exactly one person name must be primary",
      });
    }
  });

export const quickAddRowSchema = z.object({
  clientKey: z.string().min(1).max(80),
  name: z.string().trim().min(1).max(200),
  relationship: relativeRelationshipSchema,
  parentLinkType: relationshipTypeSchema.default("biological"),
  relativeTo: z.string().min(1).max(80),
  livingStatus: z.enum(["living", "deceased", "unknown"]).default("unknown"),
  isMinor: z.boolean().default(false),
});

export const quickAddSchema = z.object({
  rows: z.array(quickAddRowSchema).min(1).max(100),
  confirmPossibleDuplicates: z.boolean().default(false),
});

export const postInputSchema = z.object({
  body: z.string().trim().min(1).max(5000),
});

export const commentInputSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

export const reactionInputSchema = z.object({
  kind: z.enum(["like", "love", "support", "celebrate"]),
});

export type ApproximateDate = z.infer<typeof approximateDateSchema>;
export type PersonInput = z.infer<typeof personInputSchema>;
export type QuickAddRow = z.infer<typeof quickAddRowSchema>;
export type QuickAddInput = z.infer<typeof quickAddSchema>;
