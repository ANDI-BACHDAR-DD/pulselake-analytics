import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";

/** Rebuilds the test database from the real migrations, so the tests check the same policies that run in production. */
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
}
