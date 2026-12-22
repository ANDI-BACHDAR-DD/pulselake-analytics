import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authenticateKey } from "@/lib/api-keys";
import { asUser } from "@/lib/db/client";
import { projects } from "@/lib/db/schema";
import { addKey, createProject, listKeys, revokeKey } from "@/lib/projects";
import { admin, signUp } from "./support/fixtures";

let ana: string;
let ben: string;
beforeAll(async () => { [ana, ben] = [(await signUp()).id, (await signUp()).id]; });
afterAll(() => admin.end());

describe("projects and keys, as the signed-in person", () => {
  it("creates a project, a working key, and revokes it", async () => {
    const project = await createProject(ana, { name: "Toko Kopi ☕ API", retentionDays: 7 });
    expect(project.slug).toMatch(/^toko-kopi-api-[0-9a-f]{6}$/);
    const key = await addKey(ana, project.id, "server");
    expect(await authenticateKey(`Bearer ${key}`)).toEqual({ projectId: project.id, retentionDays: 7 });

    const [listed] = await listKeys(ana, project.id);
    expect(listed).toMatchObject({ name: "server", prefix: key.slice(0, 14), revokedAt: null });
    // Someone else's attempt changes nothing.
    await revokeKey(ben, listed!.id);
    await authenticateKey(`Bearer ${key}`);
    await revokeKey(ana, listed!.id);
    await expect(authenticateKey(`Bearer ${key}`)).rejects.toMatchObject({ status: 401 });
  });

  it("does not add keys to other people's projects, or show theirs", async () => {
    const project = await createProject(ana, { name: "Private", retentionDays: 30 });
    await addKey(ana, project.id, "server");
    await expect(addKey(ben, project.id, "mine now")).rejects.toMatchObject({ status: 404 });
    expect(await listKeys(ben, project.id)).toEqual([]);
  });

  it("holds an account to 5 projects and a project to 10 live keys", async () => {
    for (let i = 0; i < 5; i += 1) await createProject(ben, { name: `P${i}`, retentionDays: 30 });
    await expect(createProject(ben, { name: "P6", retentionDays: 30 })).rejects.toMatchObject({ status: 409 });
    const [first] = await asUser(ben, (tx) => tx.select().from(projects).where(eq(projects.name, "P0")));
    for (let i = 0; i < 10; i += 1) await addKey(ben, first!.id, `k${i}`);
    await expect(addKey(ben, first!.id, "k11")).rejects.toMatchObject({ status: 409 });
    await revokeKey(ben, (await listKeys(ben, first!.id))[0]!.id);
    await addKey(ben, first!.id, "k11");
  });
});
