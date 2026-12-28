import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import type { ObservingLocation } from "@/lib/sky-store";

export function useSavedPlaces() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const key = ["saved-places", user?.id ?? null];
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });

  const { data } = useQuery({
    queryKey: key,
    enabled: !!user,
    queryFn: async () => {
      const { data: places, error } = await supabase
        .from("saved_locations")
        .select("id, name, latitude, longitude")
        .order("name");
      if (error) throw error;
      return places;
    },
  });

  const save = useMutation({
    mutationFn: async (place: ObservingLocation) => {
      if (!user) throw new Error("Connexion requise");
      const { error } = await supabase.from("saved_locations").insert({
        user_id: user.id,
        name: place.name,
        latitude: place.latitude,
        longitude: place.longitude,
      });
      if (error) throw error;
    },
    onSuccess: refresh,
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("saved_locations").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: refresh,
  });

  return { user, places: data ?? [], save, remove };
}
