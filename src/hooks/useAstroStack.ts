import { useState, useCallback, useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { startAstroContributionUpload } from "@/features/astrostack/api/contribution-upload";
import {
  failureMessage,
  type ContributionMetadata,
} from "@/features/astrostack/domain/contribution-metadata";
import {
  astroStackPollDelay,
  astroStackPublicStatusSchema,
  astroStackStatusIsActive,
  type AstroStackPublicStatus,
} from "@/features/astrostack/domain/public-status";

// ——————————————————————————————————————————
// Types exposés au UI
// ——————————————————————————————————————————

export interface AstroObject {
  id: string;
  common_name: string | null;
  type: string;
  ra_deg: number;
  dec_deg: number;
  magnitude: number | null;
  size_arcmin: number | null;
  total_lights: number;
  total_darks: number;
  total_flats: number;
  total_bias: number;
  total_contributors: number;
  total_exposure_hours: number;
  master_image_url: string | null;
  master_updated_at: string | null;
}

export type AstroUploadDraft = ContributionMetadata & { file: File };

export interface UploadProgress {
  id: string;
  filename: string;
  progress: number; // 0–100
  status: "uploading" | "qualifying" | "pending" | "qualified" | "rejected" | "error";
  /** Précision affichée sous le fichier : motif de rejet ou d'échec. */
  detail?: string;
}

const stackRequestResponseSchema = z
  .object({
    job: z
      .object({
        replayed: z.boolean(),
        lights_count: z.number().int().min(0),
        state: z.enum(["queued", "active", "cooldown", "completed", "terminal"]),
      })
      .strict(),
  })
  .strict();

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

async function fetchAstroStackStatus(
  objectId: string,
  signal: AbortSignal,
): Promise<AstroStackPublicStatus> {
  const params = new URLSearchParams({ object_id: objectId });
  const response = await fetch(`/api/astrostack/status?${params}`, {
    method: "GET",
    cache: "no-store",
    signal,
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error =
      body && typeof body === "object" && "error" in body && typeof body.error === "string"
        ? body.error
        : "État AstroStack indisponible.";
    throw new Error(error);
  }
  const parsed = astroStackPublicStatusSchema.safeParse(body);
  if (!parsed.success) throw new Error("Réponse AstroStack invalide.");
  return parsed.data;
}

export const ASTRO_OBJECTS_KEY = ["astro-objects"];

/** Le catalogue est court : il est chargé en entier et filtré sur place. */
export async function fetchAstroObjects(): Promise<AstroObject[]> {
  const { data, error } = await supabase
    .from("astro_objects")
    .select("*")
    .order("total_lights", { ascending: false })
    .order("id");
  if (error) throw error;
  return data as AstroObject[];
}

const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

function matchesSearch({ id, common_name }: AstroObject, query: string): boolean {
  return `${normalize(id)} ${normalize(common_name ?? "")}`.includes(normalize(query));
}

// ——————————————————————————————————————————
// Dépôt d'une image
// ——————————————————————————————————————————

/** Erreur dont le message s'adresse directement à l'utilisateur. */
class UploadError extends Error {}

/** Session à jour : un long transfert peut dépasser la durée de vie d'un jeton. */
async function currentSession() {
  const { data } = await supabase.auth.getSession();
  return data.session;
}

async function postAsUser(url: string, body: unknown): Promise<Response> {
  const session = await currentSession();
  if (!session) throw new UploadError("Votre session a expiré. Reconnectez-vous.");
  return fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify(body),
  });
}

/** Envoie le fichier puis l'enregistre ; renvoie l'identifiant de la contribution. */
async function transferFrame(
  { file, ...metadata }: AstroUploadDraft,
  onProgress: (progress: number) => void,
): Promise<string> {
  const session = await currentSession();
  if (!session) throw new UploadError("Votre session a expiré. Reconnectez-vous.");
  const transfer = startAstroContributionUpload(
    file,
    session.access_token,
    session.user.id,
    metadata,
    { onProgress },
  );
  const { uploadId } = await transfer.completed;
  if (uploadId) return uploadId;

  const response = await postAsUser("/api/astrostack/upload", {
    ...metadata,
    storage_path: transfer.path,
    original_filename: file.name,
    file_size_bytes: file.size,
  });
  const registered = (await response.json().catch(() => ({}))) as {
    upload?: { id: string };
    error?: string;
  };
  if (!response.ok || !registered.upload) {
    throw new UploadError(registered.error ?? "L'enregistrement a échoué.");
  }
  return registered.upload.id;
}

const QUALIFICATION_CHECKS = 60;

/** Suit l'analyse pendant une dizaine de minutes ; elle se poursuit ensuite sans la page. */
async function followQualification(
  uploadId: string,
  update: (change: Partial<UploadProgress>) => void,
): Promise<void> {
  for (let attempt = 0; attempt < QUALIFICATION_CHECKS; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(10_000, 2_000 + attempt * 500)));
    const response = await postAsUser("/api/astrostack/qualify", { upload_id: uploadId }).catch(
      (error: unknown) => {
        if (error instanceof UploadError) throw error;
        return null; // Coupure réseau passagère : la vérification suivante prend le relais.
      },
    );
    if (!response?.ok) continue;
    const { upload, job } = (await response.json()) as {
      upload?: { status: string };
      job?: { status: string; progress: number; error_code?: string | null } | null;
    };
    switch (upload?.status) {
      case "approved":
      case "published":
        return update({ status: "qualified", progress: 100 });
      case "rejected":
        return update({
          status: "rejected",
          detail: "Qualité ou cadrage insuffisant pour rejoindre le master.",
        });
      case "duplicate":
        return update({ status: "rejected", detail: "Cette image a déjà été déposée." });
      case "failed":
        return update({ status: "error", detail: failureMessage(job?.error_code) });
      default:
        update({ progress: job?.progress ?? 0 });
    }
  }
  update({ status: "pending" });
}

// ——————————————————————————————————————————
// Hook principal
// ——————————————————————————————————————————

export function useAstroStack() {
  const queryClient = useQueryClient();
  const catalogue = useQuery({
    queryKey: ASTRO_OBJECTS_KEY,
    queryFn: fetchAstroObjects,
    staleTime: 60_000,
    retry: 1,
  });
  const [selectedId, selectObject] = useState<string | null>(null);
  const selectedObject = catalogue.data?.find(({ id }) => id === selectedId) ?? null;
  const [publicStatus, setPublicStatus] = useState<AstroStackPublicStatus | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [isStatusStale, setIsStatusStale] = useState(false);
  const [userUploads, setUserUploads] = useState<UploadProgress[]>([]);
  const [isSubmittingStack, setIsSubmittingStack] = useState(false);
  const [statusRefreshKey, setStatusRefreshKey] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");

  const objects = useMemo(
    () => (catalogue.data ?? []).filter((object) => matchesSearch(object, searchQuery)),
    [catalogue.data, searchQuery],
  );
  const reloadObjects = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ASTRO_OBJECTS_KEY }),
    [queryClient],
  );

  useEffect(() => {
    const objectId = selectedId;
    if (!objectId) {
      setPublicStatus(null);
      setStatusError(null);
      setIsStatusStale(false);
      setIsLoadingStatus(false);
      return;
    }

    let stopped = false;
    let latestStatus: AstroStackPublicStatus | null = null;
    let consecutiveFailures = 0;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    setPublicStatus(null);
    setStatusError(null);
    setIsStatusStale(false);
    setIsLoadingStatus(true);

    const clearTimer = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };

    const schedule = (poll: () => Promise<void>) => {
      clearTimer();
      if (stopped || document.hidden) return;
      timer = setTimeout(() => void poll(), astroStackPollDelay(latestStatus, consecutiveFailures));
    };

    const poll = async () => {
      if (stopped || document.hidden) return;
      controller?.abort();
      controller = new AbortController();
      try {
        const next = await fetchAstroStackStatus(objectId, controller.signal);
        if (stopped) return;
        latestStatus = next;
        consecutiveFailures = 0;
        setPublicStatus(next);
        setStatusError(null);
        setIsStatusStale(false);
        const refreshed = (object: AstroObject): AstroObject =>
          object.id === objectId
            ? {
                ...object,
                total_lights: next.object.total_lights,
                total_exposure_hours: next.object.total_exposure_hours,
                total_contributors: next.object.total_contributors,
                master_image_url: next.master?.preview_url ?? null,
                master_updated_at: next.master?.created_at ?? null,
              }
            : object;
        queryClient.setQueryData<AstroObject[]>(ASTRO_OBJECTS_KEY, (current) =>
          current?.map(refreshed),
        );
      } catch (error) {
        if (stopped || isAbortError(error)) return;
        consecutiveFailures += 1;
        setStatusError(error instanceof Error ? error.message : "État AstroStack indisponible.");
        setIsStatusStale(latestStatus !== null);
      } finally {
        if (!stopped) {
          setIsLoadingStatus(false);
          schedule(poll);
        }
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        clearTimer();
        controller?.abort();
      } else {
        clearTimer();
        void poll();
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    void poll();
    return () => {
      stopped = true;
      clearTimer();
      controller?.abort();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [selectedId, statusRefreshKey, queryClient]);

  const uploadFrames = useCallback(
    async (drafts: AstroUploadDraft[]) => {
      if (!(await currentSession())) {
        toast.error("Connectez-vous pour contribuer.");
        return;
      }
      const queue = drafts.map((draft) => ({ id: crypto.randomUUID(), draft }));
      setUserUploads((current) => [
        ...queue.map(({ id, draft }) => ({
          id,
          filename: draft.file.name,
          progress: 0,
          status: "uploading" as const,
        })),
        ...current,
      ]);

      // Un transfert à la fois ; l'analyse de chaque fichier se suit sans bloquer le suivant.
      const analyses: Promise<void>[] = [];
      for (const { id, draft } of queue) {
        const update = (change: Partial<UploadProgress>) =>
          setUserUploads((current) =>
            current.map((item) => (item.id === id ? { ...item, ...change } : item)),
          );
        const fail = (error: unknown) =>
          update({
            status: "error",
            detail: error instanceof UploadError ? error.message : "Le transfert a été interrompu.",
          });
        try {
          const uploadId = await transferFrame(draft, (progress) => update({ progress }));
          update({ progress: 0, status: "qualifying" });
          analyses.push(followQualification(uploadId, update).catch(fail));
        } catch (error) {
          console.error("[astrostack] transfert", error);
          fail(error);
        }
      }
      await Promise.all(analyses);
      await reloadObjects();
      setStatusRefreshKey((current) => current + 1);
    },
    [reloadObjects],
  );

  // Lance un stacking pour l'objet sélectionné
  const triggerStacking = useCallback(
    async (objectId: string) => {
      const session = await currentSession();
      if (!session) {
        toast.error("Connectez-vous pour demander un calcul.");
        return;
      }
      setIsSubmittingStack(true);
      try {
        const res = await fetch("/api/astrostack/stack-trigger", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({ object_id: objectId }),
        });
        const body: unknown = await res.json().catch(() => null);
        if (!res.ok) {
          const message =
            body && typeof body === "object" && "error" in body && typeof body.error === "string"
              ? body.error
              : "Impossible de demander le stacking.";
          throw new Error(message);
        }

        const parsed = stackRequestResponseSchema.safeParse(body);
        if (!parsed.success) throw new Error("Réponse de stacking invalide.");

        switch (parsed.data.job.state) {
          case "queued":
            toast.success("Stacking ajouté à la file scientifique", {
              description: `${parsed.data.job.lights_count} LIGHT validées`,
            });
            break;
          case "active":
            toast.info("Un calcul est déjà en cours.");
            break;
          case "cooldown":
            toast.info("Recalcul récent, veuillez patienter.");
            break;
          case "completed":
            toast.info("Le résultat est déjà disponible.");
            break;
          case "terminal":
            toast.warning("Le calcul précédent est terminé sans résultat publié.");
            break;
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Impossible de demander le stacking.");
      } finally {
        setIsSubmittingStack(false);
        setStatusRefreshKey((current) => current + 1);
        void reloadObjects();
      }
    },
    [reloadObjects],
  );

  const refresh = useCallback(() => {
    void reloadObjects();
    setStatusRefreshKey((current) => current + 1);
  }, [reloadObjects]);

  return {
    /** Catalogue complet, puis objets correspondant à la recherche. */
    catalogue: catalogue.data ?? null,
    catalogueFailed: catalogue.isError,
    objects,
    selectedObject,
    publicStatus,
    isLoadingStatus,
    statusError,
    isStatusStale,
    userUploads,
    isLoadingObjects: catalogue.isPending,
    isSubmittingStack,
    isPipelineActive: astroStackStatusIsActive(publicStatus),
    searchQuery,
    setSearchQuery,
    selectObject,
    uploadFrames,
    triggerStacking,
    refresh,
  };
}
