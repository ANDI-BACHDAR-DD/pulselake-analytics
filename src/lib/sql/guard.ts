import pgParser from "node-sql-parser/build/postgresql.js";
import { AppError } from "@/lib/errors";

/**
 * The first of two layers. It explains what is not allowed before the query reaches the database, and refuses anything
 * it does not recognise. The second layer is the role the query runs as (supabase/migrations/0005_sql_sandbox.sql):
 * even a query that slips past this file can only read one project's events.
 */
export const MAX_SQL_LENGTH = 10_000;
const MAX_DEPTH = 40;
const TABLE = "event_logs";

/** Everything a query may call. Not on the list: functions that sleep, change settings, read files, run SQL from a string, or build huge values from tiny input. */
const FUNCTIONS = new Set(`
  count sum avg min max percentile_cont percentile_disc mode stddev stddev_pop stddev_samp variance var_pop var_samp corr
  bool_and bool_or every string_agg array_agg json_agg jsonb_agg json_object_agg jsonb_object_agg
  row_number rank dense_rank percent_rank cume_dist ntile lag lead first_value last_value nth_value
  now date_trunc date_part date_bin age to_char to_date to_timestamp make_interval current_timestamp current_date justify_interval
  abs ceil ceiling floor round trunc sqrt cbrt power exp ln log mod sign greatest least width_bucket div
  lower upper initcap trim btrim ltrim rtrim length char_length substring substr left right replace split_part strpos concat concat_ws
  starts_with regexp_replace regexp_match regexp_count reverse coalesce nullif
  jsonb_typeof jsonb_array_length jsonb_extract_path jsonb_extract_path_text jsonb_object_keys jsonb_each jsonb_each_text
  jsonb_array_elements jsonb_array_elements_text jsonb_build_object json_build_object to_jsonb to_json jsonb_strip_nulls
  unnest array_length cardinality array_to_string generate_series
`.trim().split(/\s+/));
export const ALLOWED_FUNCTIONS: readonly string[] = [...FUNCTIONS];
/** Part of the language, but the parser reports them as function calls. */
const KEYWORDS = new Set(["any", "some", "all", "exists", "not"]);

const TYPES = new Set("TEXT VARCHAR CHAR INT INT4 INT8 INTEGER BIGINT SMALLINT NUMERIC DECIMAL FLOAT REAL FLOAT4 FLOAT8 DOUBLE BOOLEAN BOOL DATE TIME TIMESTAMP TIMESTAMPTZ INTERVAL JSON JSONB UUID".split(" "));
TYPES.add("DOUBLE PRECISION");

/** AST node types that are expressions and nothing more. A type the parser adds in a later version is refused until someone looks at it. */
const NODES = new Set(`
  select expr default origin function aggr_func window_func window column_ref expr_list binary_expr unary_expr cast case when else
  number bigint bool null string single_quote_string double_quote_string star interval extract array boolean param
  distinct asc desc date time timestamp timestamptz values escape
`.trim().split(/\s+/));

export class SqlRefused extends AppError {
  constructor(message: string, code = "SQL_REFUSED", readonly position?: number) {
    super(422, code, message);
  }
}
/** The parser could not read it. PostgreSQL usually has the better explanation, so the caller asks it. */
export class SqlUnreadable extends SqlRefused {
  constructor(position?: number) {
    super("The safety check could not read this query. It may use a form that SQL Studio does not support.", "SQL_UNREADABLE", position);
  }
}

type Node = Record<string, unknown>;
const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === null || value === undefined ? [] : [value]);

const parser = new pgParser.Parser();

/** Returns the text to run: the same query, without a trailing semicolon. Throws SqlRefused with a reason meant for the person who wrote it. */
export function checkSql(input: string): string {
  const sql = input.replace(/\r\n?/g, "\n").trim().replace(/(\s*;)+$/, "");
  if (!sql) throw new SqlRefused("Write a query first.");
  if (sql.length > MAX_SQL_LENGTH) throw new SqlRefused(`A query can have at most ${MAX_SQL_LENGTH.toLocaleString("en-US")} characters.`);
  checkText(sql);
  let ast: unknown;
  try {
    ast = parser.astify(sql);
  } catch (error) {
    const at = (error as { location?: { start?: { offset?: number } } }).location?.start?.offset;
    throw new SqlUnreadable(at === undefined ? undefined : at + 1);
  }
  const statements = list(ast);
  if (statements.length !== 1) throw new SqlRefused("Run one query at a time.");
  checkSelect(statements[0], new Set());
  return sql;
}

/** Spellings that PostgreSQL and the parser could split into words differently. If the two disagree, the parser has checked some other query. */
function checkText(sql: string) {
  if (sql.includes("\0")) throw new SqlRefused("The query contains a character that is not text.");
  const bare = sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[\s\S]*?\*\//g, (part) => {
    if (part.startsWith("/*") && part.indexOf("/*", 1) > 0) throw new SqlRefused("Comments inside comments are not supported.");
    return part[0] === "'" ? "''" : part[0] === '"' ? '""' : " ";
  });
  if (/\$/.test(bare)) throw new SqlRefused("Write strings in single quotes. Dollar signs are not supported.");
  if (/(^|[^\w])(e|b|x|n|u&)(''|"")/i.test(bare)) throw new SqlRefused("Strings with a prefix, such as E'…' or U&'…', are not supported.");
  let depth = 0;
  for (const c of bare) {
    if (c === "(" && ++depth > MAX_DEPTH) throw new SqlRefused("This query is nested too deeply.");
    if (c === ")") depth--;
  }
}

function checkSelect(node: unknown, outer: ReadonlySet<string>) {
  if (!isNode(node) || node.type !== "select") {
    const verb = isNode(node) && typeof node.type === "string" ? node.type.toUpperCase() : "This statement";
    throw new SqlRefused(`SQL Studio is read-only. ${verb} is not allowed, only SELECT.`, "NOT_SELECT");
  }
  if (isNode(node.into) && node.into.position) throw new SqlRefused("SELECT INTO creates a table. SQL Studio is read-only.", "NOT_SELECT");
  if (node.locking_read) throw new SqlRefused("Queries cannot lock rows. Remove FOR UPDATE or FOR SHARE.", "NOT_SELECT");

  // A WITH name is visible to the queries after it and to the main query, not to its own body and not outside.
  // Otherwise a WITH named like a system table in one place would open that table in another.
  const names = new Set(outer);
  for (const item of list(node.with)) {
    if (!isNode(item)) throw new SqlUnreadable();
    if (item.recursive) throw new SqlRefused("WITH RECURSIVE is not supported.");
    const statement = isNode(item.stmt) && isNode(item.stmt.ast) ? item.stmt.ast : item.stmt;
    checkSelect(statement, names);
    names.add(nameOf(item.name));
  }
  for (const source of list(node.from)) checkSource(source, names);
  for (const [key, value] of Object.entries(node)) {
    if (key === "with" || key === "from" || key === "into" || key === "type") continue;
    if (key === "_next" && value) checkSelect(value, names);
    else walk(value, names);
  }
}

/** One item of a FROM list: a table, a subquery, or a function that returns rows. */
function checkSource(source: unknown, names: ReadonlySet<string>) {
  if (!isNode(source)) throw new SqlUnreadable();
  if (typeof source.table === "string") {
    // The parser does not say whether the name was quoted, so names that need quotes to keep their capitals are refused.
    const table = source.table.toLowerCase();
    const schema = source.db ?? source.schema;
    const allowed = schema ? schema === "pulselake" && table === TABLE : table === TABLE || names.has(table);
    if (!allowed) throw new SqlRefused(`Only the ${TABLE} table can be queried, not ${schema ? `${String(schema)}.` : ""}${source.table}.`, "TABLE_NOT_ALLOWED");
  } else if (!isNode(source.expr)) throw new SqlUnreadable();
  for (const [key, value] of Object.entries(source)) if (key !== "table" && key !== "db" && key !== "schema" && key !== "as") walk(value, names);
}

function walk(value: unknown, names: ReadonlySet<string>) {
  if (Array.isArray(value)) return value.forEach((item) => walk(item, names));
  if (!isNode(value)) return;
  // Subqueries inside expressions are wrapped as { ast }.
  if (isNode(value.ast)) return checkSelect(value.ast, names);
  if (value.type === "select") return checkSelect(value, names);
  if (typeof value.type === "string") {
    const type = value.type.toLowerCase();
    if (!NODES.has(type) && type !== "distinct on") throw new SqlRefused(`SQL Studio does not support ${type.replaceAll("_", " ")} here.`, "NOT_SUPPORTED");
    if (type === "function" || type === "aggr_func" || type === "window_func") checkFunction(value);
    if (type === "cast") checkCast(value);
  }
  for (const [key, child] of Object.entries(value)) if (key !== "type") walk(child, names);
}

function checkFunction(node: Node) {
  const name = node.name;
  if (typeof name === "string") return requireFunction(name.toLowerCase());
  if (!isNode(name)) throw new SqlUnreadable();
  const parts = list(name.name).map(nameOf);
  if (name.schema && nameOf(name.schema) !== "pg_catalog") throw new SqlRefused("Functions from other schemas cannot be used.", "FUNCTION_NOT_ALLOWED");
  if (parts.length !== 1) throw new SqlRefused("Functions from other schemas cannot be used.", "FUNCTION_NOT_ALLOWED");
  requireFunction(parts[0]!);
}
function requireFunction(name: string) {
  if (!FUNCTIONS.has(name) && !KEYWORDS.has(name)) throw new SqlRefused(`The function ${name}() is not available in SQL Studio.`, "FUNCTION_NOT_ALLOWED");
}

function checkCast(node: Node) {
  for (const target of list(node.target)) {
    const type = isNode(target) && typeof target.dataType === "string" ? target.dataType.toUpperCase() : "";
    if (!TYPES.has(type.replace(/\s*(WITH|WITHOUT) TIME ZONE$/, "").replace(/\[\]$/, ""))) throw new SqlRefused(`Values cannot be converted to ${type.toLowerCase() || "this type"} here.`, "TYPE_NOT_ALLOWED");
  }
}

/** PostgreSQL folds unquoted names to lower case and keeps quoted ones as written. */
function nameOf(node: unknown): string {
  if (typeof node === "string") return node.toLowerCase();
  if (isNode(node) && typeof node.value === "string") return node.type === "double_quote_string" ? node.value : node.value.toLowerCase();
  throw new SqlUnreadable();
}
