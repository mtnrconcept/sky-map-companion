import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";

export interface ObservationDraft {
  objectId: string;
  objectName: string;
  observedAt: Date;
  instrument: string;
  notes: string;
}

const PAGE = 200;

export function useObservations() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const key = ["observations", user?.id ?? null];
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });

  const query = useQuery({
    queryKey: key,
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("observations")
        .select("id, object_id, object_name, observed_at, instrument, notes")
        .order("observed_at", { ascending: false })
        .limit(PAGE);
      if (error) throw error;
      return data;
    },
  });

  const save = useMutation({
    mutationFn: async ({ id, draft }: { id: string | null; draft: ObservationDraft }) => {
      if (!user) throw new Error("Connexion requise");
      const row = {
        user_id: user.id,
        object_id: draft.objectId,
        object_name: draft.objectName,
        observed_at: draft.observedAt.toISOString(),
        instrument: draft.instrument.trim() || null,
        notes: draft.notes.trim() || null,
      };
      const { error } = id
        ? await supabase.from("observations").update(row).eq("id", id)
        : await supabase.from("observations").insert(row);
      if (error) throw error;
    },
    onSuccess: refresh,
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("observations").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: refresh,
  });

  return { query, save, remove };
}

export type Observation = NonNullable<ReturnType<typeof useObservations>["query"]["data"]>[number];
