"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { explain } from "@/lib/explain";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { runRetention, setRetention, type RetentionResult } from "@/lib/storage";

const change = z.object({ projectId: z.uuid(), days: z.union([z.literal(7), z.literal(30), z.literal(90)], "Choose 7, 30 or 90 days.") });
export async function setRetentionAction(projectId: string, days: number): Promise<{ error?: string }> {
  const { user } = await requireMember("/dashboard/storage");
  try {
    const input = change.parse({ projectId, days });
    await setRetention(user.id, input.projectId, input.days);
    revalidatePath("/dashboard", "layout");
    return {};
  } catch (error) {
    return { error: explain("setRetention", error) };
  }
}

/** The same job the schedule runs once a day. It only removes what a project's own setting already says has expired, so anyone signed in may start it early. */
export async function cleanupAction(): Promise<{ error: string } | { result: RetentionResult }> {
  await requireMember("/dashboard/storage");
  try {
    await rateLimit("cleanup", clientIp(await headers()), 5, 600);
    const result = await runRetention();
    revalidatePath("/dashboard", "layout");
    return { result };
  } catch (error) {
    return { error: explain("cleanup", error) };
  }
}
