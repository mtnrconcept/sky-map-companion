import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { PhotoError, preparePhoto } from "@/lib/prepare-photo";

/** Prépare la photo puis la confie au serveur, seul habilité à l'analyser et à la publier. */
export function useImageUpload(objectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new PhotoError("Votre session a expiré. Reconnectez-vous.");
      const headers = { Authorization: `Bearer ${data.session.access_token}` };

      const body = new FormData();
      body.set("image", await preparePhoto(file), "photo.jpg");
      body.set("objectId", objectId);
      const response = await fetch("/api/vision/analyze", { method: "POST", headers, body });
      if (!response.ok) {
        const { error } = (await response.json().catch(() => ({}))) as { error?: string };
        throw new PhotoError(error ?? "La photo n'a pas pu être envoyée.");
      }

      // La comparaison avec les autres photos se poursuit sans faire attendre.
      void fetch("/api/vision/compare", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ objectId }),
      })
        .then(() => queryClient.invalidateQueries({ queryKey: ["image-comparisons"] }))
        .catch(() => undefined);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["community-gallery"] }),
  });
}
