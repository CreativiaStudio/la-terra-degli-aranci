import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const projectRoot = path.resolve(import.meta.dirname, "..");

function walkSrc(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkSrc(full, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

test("1. Migrazione 05_rls_security_hardening.sql copre RLS integrale, drop policy, revoke anon/authenticated e sconto_fisso", () => {
  const sqlPath = path.join(projectRoot, "src/lib/migrations/05_rls_security_hardening.sql");
  const sql = fs.readFileSync(sqlPath, "utf8");

  assert.match(sql, /FROM\s+pg_tables\s+WHERE\s+schemaname\s*=\s*'public'/i);
  assert.match(sql, /ENABLE\s+ROW\s+LEVEL\s+SECURITY/i);
  assert.match(sql, /FROM\s+pg_policies/i);
  assert.match(sql, /DROP\s+POLICY\s+IF\s+EXISTS/i);
  assert.match(sql, /FOR\s+ALL\s+TO\s+service_role\s+USING\s*\(true\)\s+WITH\s+CHECK\s*\(true\)/i);
  assert.match(sql, /REVOKE\s+ALL\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public\s+FROM\s+anon,\s*authenticated/i);
  assert.match(sql, /GRANT\s+ALL\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public\s+TO\s+service_role/i);
  assert.match(sql, /ALTER\s+DEFAULT\s+PRIVILEGES\s+IN\s+SCHEMA\s+public\s+REVOKE\s+ALL\s+ON\s+TABLES\s+FROM\s+anon,\s*authenticated/i);
  assert.match(sql, /SET\s+search_path\s*=\s*public/i);
  assert.match(sql, /ALTER\s+TABLE\s+public\.quotes\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+sconto_fisso\s+NUMERIC\s+DEFAULT\s+0/i);
});

test("2. src/lib/supabase.ts non fa fallback silenzioso da service_role ad anon key", () => {
  const sbSrc = fs.readFileSync(path.join(projectRoot, "src/lib/supabase.ts"), "utf8");
  assert.doesNotMatch(
    sbSrc,
    /SUPABASE_SERVICE_ROLE_KEY\s*\|\|\s*process\.env\.NEXT_PUBLIC_SUPABASE_ANON_KEY/,
    "getServiceSupabase() non deve mai fare fallback silenzioso su NEXT_PUBLIC_SUPABASE_ANON_KEY"
  );
  assert.match(sbSrc, /SUPABASE_SERVICE_ROLE_KEY\s*\|\|\s*'mock-service-key'/);
});

test("3. Nessun modulo in src/ importa il client pubblico 'supabase' (solo getServiceSupabase server-side)", () => {
  const srcFiles = walkSrc(path.join(projectRoot, "src"));
  const offenders = [];
  for (const full of srcFiles) {
    const rel = path.relative(projectRoot, full).replace(/\\/g, "/");
    if (rel === "src/lib/supabase.ts") continue;
    const text = fs.readFileSync(full, "utf8");
    const importMatch = text.match(/import\s*\{([^}]+)\}\s*from\s*["']@\/lib\/supabase["']/g) || [];
    for (const stmt of importMatch) {
      const inner = stmt.slice(stmt.indexOf("{") + 1, stmt.indexOf("}"));
      const specs = inner.split(",").map((s) => s.trim().split(/\s+as\s+/)[0].trim());
      if (specs.includes("supabase")) offenders.push(`${rel}: ${stmt}`);
    }
  }
  assert.deepEqual(offenders, [], `Import vietati del client anon supabase: ${offenders.join("; ")}`);
});
