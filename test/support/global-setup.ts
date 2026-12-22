import { spawn, type ChildProcess } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import postgres from "postgres";
import { startUpstashShim } from "./upstash-shim";

export const REDIS_SHIM_PORT = 8380;

/**
 * Rebuilds the test database from the real migrations, so the tests check the same policies that run in production,
 * and puts a real Redis behind an Upstash-compatible REST endpoint. CI provides Redis as a service (TEST_REDIS_URL);
 * locally a throwaway redis-server is started.
 */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/pulselake_test";
  const name = new URL(url).pathname.slice(1);
  if (!/^[a-z_]*test[a-z_]*$/.test(name)) throw new Error("TEST_DATABASE_URL must point to a database with 'test' in its name");

  const admin = postgres(url.replace(/\/[^/]*$/, "/postgres"), { max: 1, onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${name} with (force)`);
  await admin.unsafe(`create database ${name}`);
  await admin.end();

  const sql = postgres(url, { max: 1, onnotice: () => {} });
  const root = join(import.meta.dirname, "../..");
  const migrations = readdirSync(join(root, "supabase/migrations")).sort().map((f) => join(root, "supabase/migrations", f));
  for (const file of [join(root, "test/support/supabase-stub.sql"), ...migrations]) await sql.begin((tx) => tx.unsafe(readFileSync(file, "utf8")));
  await sql.unsafe("alter role pulselake_app password 'test'");
  await sql.end();

  let redisServer: ChildProcess | undefined;
  let redisUrl = process.env.TEST_REDIS_URL;
  if (!redisUrl) {
    redisServer = spawn("redis-server", ["--port", "6391", "--save", "", "--appendonly", "no"], { stdio: "ignore" });
    redisUrl = "redis://127.0.0.1:6391";
    await sleep(300);
  }
  const shim = await startUpstashShim(redisUrl, REDIS_SHIM_PORT);
  return async () => {
    await shim.close();
    redisServer?.kill();
  };
}
