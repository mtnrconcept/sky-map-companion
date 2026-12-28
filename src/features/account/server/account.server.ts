import { z } from "zod";
import { stopBilling } from "@/features/billing/server/billing.server";
import { authenticateRequest, createAdminClient, noStoreJson } from "@/lib/api-auth.server";

type Admin = ReturnType<typeof createAdminClient>;

/** Mot à recopier pour confirmer : un clic ne suffit pas à tout effacer. */
export const DELETE_CONFIRMATION = "SUPPRIMER";

const PRIVATE_BUCKETS = ["user-images", "astro-raw", "cosmos-evidence"] as const;

/** Tables contenant des données d'une personne, et la colonne qui la désigne. */
const PERSONAL_TABLES = {
  profiles: "id",
  saved_locations: "user_id",
  favorites: "user_id",
  observations: "user_id",
  user_images: "user_id",
  posts: "user_id",
  comments: "user_id",
  likes: "user_id",
  follows: "follower_id",
  astro_uploads: "user_id",
  xp_ledger: "user_id",
  cosmos_observations: "user_id",
  subscriptions: "user_id",
  ai_credit_events: "user_id",
  withdrawal_requests: "user_id",
  content_reports: "reporter_id",
} as const;

const EXPORT_PAGE = 1000;

async function readAll(admin: Admin, table: string, column: string, userId: string) {
  const rows: unknown[] = [];
  for (;;) {
    const { data, error } = await admin
      .from(table)
      .select("*")
      .eq(column, userId)
      .order(table === "subscriptions" ? "user_id" : "id")
      .range(rows.length, rows.length + EXPORT_PAGE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data ?? []).length < EXPORT_PAGE) return rows;
  }
}

export async function handleAccountExport(request: Request): Promise<Response> {
  try {
    const user = await authenticateRequest(request);
    if (!user) return noStoreJson({ error: "Connectez-vous." }, { status: 401 });
    const admin = createAdminClient();
    const tables: Record<string, unknown> = {};
    for (const [table, column] of Object.entries(PERSONAL_TABLES)) {
      tables[table] = await readAll(admin, table, column, user.id);
    }
    return noStoreJson({
      exported_at: new Date().toISOString(),
      account: { id: user.id, email: user.email, created_at: user.created_at },
      ...tables,
    });
  } catch (reason) {
    console.error("[account] export", reason);
    return noStoreJson({ error: "La copie n'a pas pu être préparée." }, { status: 503 });
  }
}

/** Tous les fichiers sous un dossier, sous-dossiers compris. */
export async function listFiles(admin: Admin, bucket: string, folder: string): Promise<string[]> {
  const paths: string[] = [];
  for (let offset = 0; ; offset += EXPORT_PAGE) {
    const { data, error } = await admin.storage
      .from(bucket)
      .list(folder, { limit: EXPORT_PAGE, offset });
    if (error) throw error;
    for (const entry of data) {
      const path = `${folder}/${entry.name}`;
      // Le stockage ne donne pas d'identifiant aux dossiers.
      if (entry.id === null) paths.push(...(await listFiles(admin, bucket, path)));
      else paths.push(path);
    }
    if (data.length < EXPORT_PAGE) return paths;
  }
}

async function deleteFiles(admin: Admin, userId: string) {
  for (const bucket of PRIVATE_BUCKETS) {
    const paths = await listFiles(admin, bucket, userId);
    for (let start = 0; start < paths.length; start += 100) {
      const { error } = await admin.storage.from(bucket).remove(paths.slice(start, start + 100));
      if (error) throw error;
    }
  }
}

/** Les images brutes peuvent aussi être chez Cloudflare, hors de portée du site. */
async function reportExternalFiles(admin: Admin, userId: string) {
  const { data, error } = await admin
    .from("astro_uploads")
    .select("id, storage_bucket, storage_key")
    .eq("user_id", userId)
    .eq("storage_backend", "r2");
  if (error) throw error;
  if (data.length) console.warn("[account] fichiers R2 à effacer à la main", data);
}

const deletionSchema = z.object({ confirmation: z.literal(DELETE_CONFIRMATION) });

export async function handleAccountDeletion(request: Request): Promise<Response> {
  const body: unknown = await request.json().catch(() => null);
  if (!deletionSchema.safeParse(body).success) {
    return noStoreJson({ error: `Recopiez le mot ${DELETE_CONFIRMATION}.` }, { status: 400 });
  }
  try {
    const user = await authenticateRequest(request);
    if (!user) return noStoreJson({ error: "Connectez-vous." }, { status: 401 });
    const admin = createAdminClient();
    // Dans cet ordre : une panne au milieu laisse un compte où l'on peut
    // toujours se connecter et recommencer, jamais un prélèvement sans compte.
    await stopBilling(admin, user.id);
    await reportExternalFiles(admin, user.id);
    await deleteFiles(admin, user.id);
    const { error } = await admin.rpc("prepare_account_deletion", { p_user_id: user.id });
    if (error) throw error;
    const { error: deletionError } = await admin.auth.admin.deleteUser(user.id);
    if (deletionError) throw deletionError;
    return noStoreJson({ deleted: true });
  } catch (reason) {
    console.error("[account] deletion", reason);
    return noStoreJson(
      { error: "La suppression n'est pas terminée. Réessayez dans un instant." },
      { status: 503 },
    );
  }
}
