const CLAUSE = /^(from|where|group by|having|order by|limit|offset|window|union all|union|intersect|except|left join|right join|full join|inner join|cross join|join)\b/i;

/**
 * The AI often answers with the whole query on one line. This adds line breaks and changes nothing else: words, strings
 * and comments stay exactly as they are. A query that already has lines is left alone.
 */
export function formatSql(sql: string): string {
  if (sql.includes("\n") || sql.length < 60) return sql;
  let out = "";
  let indent = "";
  // One entry per open parenthesis: what to return to when it holds a subquery, null for everything else.
  const stack: ({ indent: string; selecting: boolean } | null)[] = [];
  let selecting = false;
  const inside = () => stack.length > 0 && stack.at(-1) === null;
  for (let i = 0; i < sql.length; ) {
    const rest = sql.slice(i);
    const quoted = /^('(?:[^']|'')*'|"(?:[^"]|"")*")/.exec(rest)?.[0];
    if (quoted) {
      out += quoted;
      i += quoted.length;
      continue;
    }
    const c = sql[i]!;
    if (c === "(") {
      if (/^\(\s*(select|with)\b/i.test(rest)) {
        stack.push({ indent, selecting });
        indent += "  ";
        out += `(\n${indent}`;
        i += /^\(\s*/.exec(rest)![0].length;
        continue;
      }
      stack.push(null);
    } else if (c === ")") {
      const back = stack.pop();
      if (back) {
        ({ indent, selecting } = back);
        out = `${out.trimEnd()}\n${indent}`;
      }
    } else if (!inside() && /\s/.test(c)) {
      const next = rest.trimStart();
      const clause = CLAUSE.exec(next);
      if (clause) {
        selecting = false;
        out = `${out.trimEnd()}\n${indent}${clause[0]}`;
        i += rest.length - next.length + clause[0].length;
        continue;
      }
      if (/^select\b/i.test(next)) out = `${out.trimEnd()}\n${indent}`;
      else out += c;
      i += /^select\b/i.test(next) ? rest.length - next.length : 1;
      continue;
    } else if (!inside() && /^select\b/i.test(rest) && !/\w/.test(sql[i - 1] ?? "")) {
      selecting = true;
      out += rest.slice(0, 6);
      i += 6;
      continue;
    } else if (c === "," && !inside() && selecting) {
      out += `,\n${indent}       `;
      i += /^,\s*/.exec(rest)![0].length;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}
