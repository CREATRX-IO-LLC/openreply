/**
 * Bind an existing Open Reply workspace to Amanda's Studio tenant.
 * Default is dry-run. Never run this against production from an agent.
 *
 *   npx tsx incension/studio-api/provision.ts --workspace-id <id>
 *   npx tsx incension/studio-api/provision.ts --workspace-id <id> --apply --confirm-amanda-workspace
 *
 * This script does not create Instagram connections and will refuse a
 * workspace already connected to @grxnteverett.
 */
import { prisma } from "@/lib/db/client";
import { upsertBinding, getBinding } from "./tables";

function arg(name: string): string | undefined {
  const idx = process.argv.indexOf(name);
  if (idx === -1) return undefined;
  const value = process.argv[idx + 1];
  if (!value || value.startsWith("--")) return "";
  return value;
}

function has(name: string): boolean {
  return process.argv.includes(name);
}

async function main() {
  const workspaceId = arg("--workspace-id") || process.env.STUDIO_API_WORKSPACE_ID;
  const tenantKey = arg("--tenant") || process.env.STUDIO_API_TENANT || "amanda-banks";
  const apply = has("--apply");
  const confirmed = has("--confirm-amanda-workspace");

  if (!workspaceId) {
    console.error("Missing --workspace-id (or STUDIO_API_WORKSPACE_ID).");
    process.exit(1);
  }

  if (apply && !confirmed) {
    console.error("Refusing --apply without --confirm-amanda-workspace.");
    process.exit(1);
  }

  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      id: true,
      name: true,
      instagramAccounts: { select: { username: true } },
    },
  });

  if (!workspace) {
    console.error(`Workspace ${workspaceId} was not found.`);
    process.exit(1);
  }

  const taken = workspace.instagramAccounts.find(
    (account) => account.username.toLowerCase() === "grxnteverett"
  );
  if (taken) {
    console.error(
      "Refusing to bind a workspace connected to @grxnteverett. Create a separate workspace for Amanda."
    );
    process.exit(1);
  }

  const existing = await getBinding(workspaceId);
  const plan = {
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    tenantKey,
    existingBinding: existing,
    instagramAccounts: workspace.instagramAccounts.map((a) => a.username),
    apply,
  };

  console.log(JSON.stringify(plan, null, 2));

  if (!apply) {
    console.log("\nDry-run only. Re-run with --apply --confirm-amanda-workspace to write the binding.");
    return;
  }

  const binding = await upsertBinding({ workspaceId, tenantKey });
  console.log("Bound", binding);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
  });
