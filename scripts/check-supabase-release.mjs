import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const cwd = process.cwd();
const supabaseDir = path.join(cwd, "supabase");
const migrationsDir = path.join(supabaseDir, "migrations");
const schemaPath = path.join(supabaseDir, "schema.sql");

const requiredTables = [
  "ingredients",
  "recipes",
  "recipe_sources",
  "favorites",
  "shopping_items",
  "partner_links",
  "family_groups",
  "family_members",
  "account_deletion_requests",
  "account_deletion_request_events",
];

const requiredPolicies = {
  recipes: [
    "recipes_select_public",
    "recipes_insert_service_role",
    "recipes_update_service_role",
    "recipes_delete_service_role",
  ],
  recipe_sources: [
    "recipe_sources_select_public",
    "recipe_sources_insert_service_role",
    "recipe_sources_update_service_role",
    "recipe_sources_delete_service_role",
  ],
  partner_links: ["partner_links_select_active"],
  account_deletion_requests: [
    "account_deletion_requests_select_own",
    "account_deletion_requests_insert_own",
  ],
  account_deletion_request_events: ["account_deletion_request_events_select_own"],
};

const serviceRolePolicies = [
  "recipes_insert_service_role",
  "recipes_update_service_role",
  "recipes_delete_service_role",
  "recipe_sources_insert_service_role",
  "recipe_sources_update_service_role",
  "recipe_sources_delete_service_role",
];

const requiredMigrationFiles = [
  "20260228000000_init_schema.sql",
  "20260228001000_verify_rls.sql",
  "20260310140000_add_shopping_items.sql",
  "20260421000000_release_hardening_guest_device_rls.sql",
  "20260421010000_add_account_deletion_requests.sql",
  "20260421020000_add_account_deletion_request_events.sql",
  "20260425010000_add_family_share_and_community_images.sql",
  "20260508133157_add_recipe_sources_and_release_metadata.sql",
  "20260508133307_add_partner_links.sql",
  "20260508143719_optimize_rls_initplan.sql",
  "20260521160347_add_family_group_rpc.sql",
  "20261202000200_verified_guest_ownership.sql",
];

function readSqlBundle() {
  if (!existsSync(schemaPath)) {
    throw new Error("supabase/schema.sql is missing");
  }
  if (!existsSync(migrationsDir)) {
    throw new Error("supabase/migrations is missing");
  }

  const migrationSources = readdirSync(migrationsDir)
    .filter((fileName) => fileName.endsWith(".sql"))
    .sort()
    .map((fileName) => {
      const filePath = path.join(migrationsDir, fileName);
      return `\n-- ${fileName}\n${readFileSync(filePath, "utf8")}`;
    });

  return `${readFileSync(schemaPath, "utf8")}\n${migrationSources.join("\n")}`.toLowerCase();
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasCreateTable(sql, tableName) {
  return new RegExp(
    `create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?public\\.${escapeRegex(tableName)}\\b`,
    "i",
  ).test(sql);
}

function hasRls(sql, tableName) {
  return new RegExp(
    `alter\\s+table\\s+public\\.${escapeRegex(tableName)}\\s+enable\\s+row\\s+level\\s+security`,
    "i",
  ).test(sql);
}

function hasPolicy(sql, tableName, policyName) {
  return new RegExp(
    `create\\s+policy\\s+${escapeRegex(policyName)}\\s+on\\s+public\\.${escapeRegex(tableName)}\\b`,
    "i",
  ).test(sql);
}

function getPolicyBlock(sql, policyName) {
  const marker = `create policy ${policyName.toLowerCase()}`;
  const start = sql.indexOf(marker);
  if (start < 0) {
    return "";
  }

  const end = sql.indexOf(";", start);
  return end >= 0 ? sql.slice(start, end + 1) : sql.slice(start);
}

function addResult(results, level, label, detail) {
  results.push({ level, label, detail });
}

const results = [];
const sql = readSqlBundle();

for (const fileName of requiredMigrationFiles) {
  if (existsSync(path.join(migrationsDir, fileName))) {
    addResult(results, "pass", fileName, "migration exists");
  } else {
    addResult(results, "fail", fileName, "release migration is missing");
  }
}

for (const tableName of requiredTables) {
  if (hasCreateTable(sql, tableName)) {
    addResult(results, "pass", `public.${tableName}`, "table DDL exists");
  } else {
    addResult(results, "fail", `public.${tableName}`, "table DDL is missing");
  }

  if (hasRls(sql, tableName)) {
    addResult(results, "pass", `${tableName} RLS`, "row level security is enabled in SQL");
  } else {
    addResult(results, "fail", `${tableName} RLS`, "row level security enable statement is missing");
  }

  for (const policyName of requiredPolicies[tableName] ?? []) {
    if (hasPolicy(sql, tableName, policyName)) {
      addResult(results, "pass", `${tableName}.${policyName}`, "policy exists");
    } else {
      addResult(results, "fail", `${tableName}.${policyName}`, "policy is missing");
    }
  }
}

const ownershipMigration = readFileSync(
  path.join(migrationsDir, "20261202000200_verified_guest_ownership.sql"), "utf8",
);
const ownershipUsesSession = ownershipMigration.includes("using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))")
  && ownershipMigration.includes("as $$ select null::text $$")
  && ownershipMigration.includes("revoke all on public.family_groups, public.family_members from public, anon, authenticated");
addResult(results, ownershipUsesSession ? "pass" : "fail", "Guest ownership",
  "private ownership uses auth.uid() and legacy device authorization is disabled");

for (const policyName of serviceRolePolicies) {
  const block = getPolicyBlock(sql, policyName);
  if (!block) {
    continue;
  }

  if (block.includes("to service_role")) {
    addResult(results, "pass", `${policyName} role`, "restricted to service_role");
  } else {
    addResult(results, "fail", `${policyName} role`, "must be restricted to service_role");
  }
}

const partnerLinksMigration = readFileSync(
  path.join(migrationsDir, "20260508133307_add_partner_links.sql"),
  "utf8",
).toLowerCase();
if (
  partnerLinksMigration.includes("revoke insert, update, delete on public.partner_links from anon, authenticated") &&
  partnerLinksMigration.includes("grant select on public.partner_links to anon, authenticated")
) {
  addResult(results, "pass", "partner_links privileges", "anon/authenticated writes are revoked and reads are allowed");
} else {
  addResult(results, "fail", "partner_links privileges", "must revoke anon/authenticated writes and grant read-only access");
}

if (
  sql.includes("create or replace function public.create_family_group") &&
  sql.includes("create or replace function public.join_family_group_by_invite_code") &&
  sql.includes("create or replace function public.get_family_group_members") &&
  sql.includes("family_group_access_denied") &&
  sql.includes("security definer") &&
  sql.includes("grant execute on function public.join_family_group_by_invite_code(text, text) to anon, authenticated") &&
  sql.includes("grant execute on function public.get_family_group_members(uuid) to anon, authenticated")
) {
  addResult(results, "pass", "family invite RPC", "invite-code join and member reads use constrained security-definer functions");
} else {
  addResult(
    results,
    "fail",
    "family invite RPC",
    "must expose constrained create/join/member RPCs so invite-code joins do not require pre-existing membership or recursive RLS reads",
  );
}

const failures = results.filter((item) => item.level === "fail");
const passes = results.filter((item) => item.level === "pass");

console.log("Supabase release contract check");
console.log(`Passes: ${passes.length}`);
console.log(`Failures: ${failures.length}`);

if (failures.length > 0) {
  console.log("\nFAIL");
  for (const item of failures) {
    console.log(`- ${item.label}: ${item.detail}`);
  }
  process.exit(1);
}

console.log("\nPASS");
console.log("- required release migrations exist");
console.log("- required tables have RLS enabled in SQL");
console.log("- required ownership and service-role policies are present");
console.log("- partner_links is read-only for anon/authenticated users");
console.log("- family invite-code RPC contract is present");
