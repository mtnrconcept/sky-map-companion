import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { DATABASE_CONFIGURED } from "@/lib/database";
import { USER_IMAGES_BUCKET } from "./domain/photos";

export const PROFILE_KEY = "profile";

/** Une panne et une absence ne se disent pas pareil : seule la panne lève une erreur. */
export function usePublicProfile(userId: string) {
  return useQuery({
    queryKey: [PROFILE_KEY, userId],
    enabled: DATABASE_CONFIGURED,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_public_profile", { p_user_id: userId });
      if (error) throw error;
      return data[0] ?? null;
    },
  });
}

export function publicImageUrl(path: string | null | undefined): string | undefined {
  if (!path || !DATABASE_CONFIGURED) return undefined;
  return supabase.storage.from(USER_IMAGES_BUCKET).getPublicUrl(path).data.publicUrl;
}
