import { z } from "zod";
import { missingForBilling } from "@/features/billing/server/billing.server";
import { USER_IMAGES_BUCKET } from "@/features/community/domain/photos";
import { authenticateRequest, createAdminClient, noStoreJson } from "@/lib/api-auth.server";
import {
  DECISIONS,
  REPORT_TARGETS,
  type ReportedContent,
  type ReportReason,
  type ReportTarget,
} from "../domain/reports";

type Admin = ReturnType<typeof createAdminClient>;

const TABLES = {
  post: { table: "posts", text: "content" },
  comment: { table: "comments", text: "content" },
  image: { table: "user_images", text: "object_name" },
} as const;

async function asAdmin(
  request: Request,
  action: (admin: Admin, adminId: string) => Promise<Response>,
): Promise<Response> {
  try {
    const user = await authenticateRequest(request);
    if (!user) return noStoreJson({ error: "Connectez-vous." }, { status: 401 });
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("site_admins")
      .select("user_id")
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) throw error;
    if (!data) return noStoreJson({ error: "Page réservée à l'administration." }, { status: 403 });
    return await action(admin, user.id);
  } catch (reason) {
    console.error("[moderation]", reason);
    return noStoreJson({ error: "Administration indisponible." }, { status: 503 });
  }
}

const reportSchema = z.object({
  target_type: z.enum(REPORT_TARGETS),
  target_id: z.string(),
  reason: z.string().transform((reason) => reason as ReportReason),
  details: z.string().nullable(),
  created_at: z.string(),
});

async function describeTarget(admin: Admin, type: ReportTarget, id: string) {
  if (type === "profile") {
    const { data, error } = await admin
      .from("profiles")
      .select("display_name, bio, avatar_path")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    const profile = z
      .object({
        display_name: z.string().nullable(),
        bio: z.string().nullable(),
        avatar_path: z.string().nullable(),
      })
      .safeParse(data).data;
    const text = [profile?.display_name, profile?.bio].filter(Boolean).join(" · ");
    return {
      excerpt: profile ? text || "Profil vide" : null,
      imageUrl: imageUrl(admin, profile?.avatar_path),
      hidden: false,
    };
  }
  const { table, text } = TABLES[type];
  const columns = type === "image" ? `${text}, hidden_at, storage_path` : `${text}, hidden_at`;
  const { data, error } = await admin.from(table).select(columns).eq("id", id).maybeSingle();
  if (error) throw error;
  const row = z.record(z.string(), z.string().nullable()).safeParse(data).data;
  return {
    excerpt: row?.[text] ?? null,
    imageUrl: imageUrl(admin, row?.["storage_path"]),
    hidden: Boolean(row?.["hidden_at"]),
  };
}

function imageUrl(admin: Admin, path: string | null | undefined): string | null {
  if (!path) return null;
  return admin.storage.from(USER_IMAGES_BUCKET).getPublicUrl(path).data.publicUrl;
}

export function handleReportList(request: Request): Promise<Response> {
  return asAdmin(request, async (admin) => {
    const { data, error } = await admin
      .from("content_reports")
      .select("target_type, target_id, reason, details, created_at")
      .eq("status", "open")
      .order("created_at")
      .limit(500);
    if (error) throw error;
    const contents = new Map<string, ReportedContent>();
    for (const report of z.array(reportSchema).parse(data)) {
      const key = `${report.target_type}:${report.target_id}`;
      let content = contents.get(key);
      if (!content) {
        content = {
          targetType: report.target_type,
          targetId: report.target_id,
          reasons: [],
          details: [],
          firstReportedAt: report.created_at,
          ...(await describeTarget(admin, report.target_type, report.target_id)),
        };
        contents.set(key, content);
      }
      content.reasons.push(report.reason);
      if (report.details) content.details.push(report.details);
    }
    return noStoreJson({
      contents: [...contents.values()],
      missingForBilling: missingForBilling(),
    });
  });
}

const decisionSchema = z.object({
  targetType: z.enum(REPORT_TARGETS),
  targetId: z.string().uuid(),
  decision: z.enum(DECISIONS),
});
type DecisionRequest = z.infer<typeof decisionSchema>;

async function applyDecision(admin: Admin, { targetType, targetId, decision }: DecisionRequest) {
  if (targetType === "profile") {
    if (decision === "keep") return;
    // Un profil n'est pas supprimé : ses textes et son image sont vidés.
    const { error } = await admin
      .from("profiles")
      .update({ display_name: null, bio: null, location: null, avatar_path: null })
      .eq("id", targetId);
    if (error) throw error;
    return;
  }
  const { table } = TABLES[targetType];
  if (decision !== "delete") {
    const hidden_at = decision === "hide" ? new Date().toISOString() : null;
    const { error } = await admin.from(table).update({ hidden_at }).eq("id", targetId);
    if (error) throw error;
    return;
  }
  if (targetType === "image") {
    const { data, error } = await admin
      .from("user_images")
      .select("storage_path")
      .eq("id", targetId)
      .maybeSingle();
    if (error) throw error;
    const path = z.object({ storage_path: z.string() }).safeParse(data).data?.storage_path;
    if (path) {
      const { error: storageError } = await admin.storage.from(USER_IMAGES_BUCKET).remove([path]);
      if (storageError) throw storageError;
    }
  }
  const { error } = await admin.from(table).delete().eq("id", targetId);
  if (error) throw error;
}

export async function handleReportDecision(request: Request): Promise<Response> {
  const body = decisionSchema.safeParse(await request.json().catch(() => null)).data;
  if (!body) return noStoreJson({ error: "Décision inconnue." }, { status: 400 });
  return asAdmin(request, async (admin, adminId) => {
    await applyDecision(admin, body);
    const { error } = await admin
      .from("content_reports")
      .update({
        status: body.decision === "keep" ? "kept" : "removed",
        reviewed_at: new Date().toISOString(),
        reviewed_by: adminId,
      })
      .eq("target_type", body.targetType)
      .eq("target_id", body.targetId)
      .eq("status", "open");
    if (error) throw error;
    return noStoreJson({ done: true });
  });
}
