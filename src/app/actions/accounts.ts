"use server";

import { z } from "zod";
import { userPipelineCtx } from "@/lib/auth";
import { act, list, str, type ActionResult } from "@/server/action-util";

const accountSchema = z
  .object({
    name: z.string().min(2).max(120),
    entity_type: z.enum(["person", "organization"]),
    aliases: z.array(z.string().max(120)).max(10),
    linkedin_url: z.string().regex(/^https:\/\/(www\.)?linkedin\.com\/(in|company|school|showcase)\/[^\s/?#]+\/?$/, "Must be a linkedin.com/in/… or /company/… profile URL"),
    entity_urn: z
      .string()
      .regex(/^urn:li:(person|organization):[A-Za-z0-9_-]+$/, "URN must look like urn:li:organization:12345 or urn:li:person:abc123")
      .nullable(),
    urn_verified: z.boolean(),
    urn_verification_note: z.string().max(500).nullable(),
    topics: z.array(z.string().max(60)).max(30),
    reason: z.string().max(500),
    active: z.boolean(),
  })
  .refine((a) => !a.urn_verified || !!a.entity_urn, { message: "A URN is required before marking it verified", path: ["urn_verified"] })
  .refine((a) => !a.urn_verified || !!a.urn_verification_note, { message: "Explain how you verified the URN", path: ["urn_verification_note"] })
  .refine((a) => !a.entity_urn || a.entity_urn.startsWith(`urn:li:${a.entity_type}:`), { message: "URN type must match the entity type", path: ["entity_urn"] });

export async function saveAccountAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const parsed = accountSchema.safeParse({
      name: str(fd, "name"),
      entity_type: str(fd, "entity_type"),
      aliases: list(fd, "aliases"),
      linkedin_url: str(fd, "linkedin_url"),
      entity_urn: str(fd, "entity_urn") || null,
      urn_verified: str(fd, "urn_verified") === "on",
      urn_verification_note: str(fd, "urn_verification_note") || null,
      topics: list(fd, "topics").map((t) => t.toLowerCase()),
      reason: str(fd, "reason"),
      active: str(fd, "active") !== "off",
    });
    if (!parsed.success) throw new Error(parsed.error.issues.map((i) => i.message).join("; "));
    const id = str(fd, "accountId");
    const res = id
      ? await ctx.db.from("account_registry").update(parsed.data).eq("id", id).eq("user_id", ctx.userId)
      : await ctx.db.from("account_registry").insert({ ...parsed.data, user_id: ctx.userId });
    if (res.error) throw new Error(res.error.message.includes("duplicate") ? "That LinkedIn URL is already in the registry." : res.error.message);
    return id ? "Account updated." : "Account added.";
  }, ["/accounts"]);
}

export async function deleteAccountAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    await ctx.db.from("account_registry").delete().eq("id", str(fd, "accountId")).eq("user_id", ctx.userId);
    return "Account removed.";
  }, ["/accounts"]);
}
