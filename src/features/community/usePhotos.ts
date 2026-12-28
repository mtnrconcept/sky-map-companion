import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { DATABASE_CONFIGURED } from "@/lib/database";
import { useAuth } from "@/hooks/useAuth";
import { preparePhoto } from "./browser/prepare-photo";
import { USER_IMAGES_BUCKET } from "./domain/photos";

export const PHOTOS_KEY = "community-photos";
const PAGE = 24;

export function usePhotos(objectId: string | null) {
  return useInfiniteQuery({
    queryKey: [PHOTOS_KEY, objectId],
    enabled: DATABASE_CONFIGURED,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      let query = supabase
        .from("user_images")
        .select("id, user_id, storage_path, object_id, object_name, uploaded_at, vision_analysis")
        .order("uploaded_at", { ascending: false })
        .limit(PAGE);
      if (objectId) query = query.eq("object_id", objectId);
      if (pageParam) query = query.lt("uploaded_at", pageParam);
      const { data, error } = await query;
      if (error) throw error;
      return data;
    },
    getNextPageParam: (page) => (page.length < PAGE ? undefined : page.at(-1)?.uploaded_at),
  });
}

export type Photo = NonNullable<ReturnType<typeof usePhotos>["data"]>["pages"][number][number];

export interface PhotoObject {
  key: string;
  name: string;
}

export function useUploadPhoto() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ file, object }: { file: File; object: PhotoObject }) => {
      if (!user) throw new Error("Connectez-vous pour envoyer une photo.");
      const image = await preparePhoto(file);
      const folder = object.key.replace(/[^a-z0-9]+/gi, "-");
      const path = `${user.id}/${folder}/${crypto.randomUUID()}.jpg`;
      const storage = supabase.storage.from(USER_IMAGES_BUCKET);
      const { error } = await storage.upload(path, image, { contentType: "image/jpeg" });
      if (error) throw error;
      const { data, error: rowError } = await supabase
        .from("user_images")
        .insert({
          user_id: user.id,
          object_id: object.key,
          object_name: object.name,
          image_url: storage.getPublicUrl(path).data.publicUrl,
          storage_path: path,
          file_size: image.size,
          mime_type: "image/jpeg",
        })
        .select("id")
        .single();
      if (rowError) {
        // Sans sa fiche, le fichier resterait en ligne sans que personne le voie.
        await storage.remove([path]);
        throw rowError;
      }
      return { id: data.id, object };
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PHOTOS_KEY] }),
  });
}

export function useDeletePhoto() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase
        .from("user_images")
        .select("storage_path")
        .eq("id", id)
        .single();
      if (error) throw error;
      const { error: fileError } = await supabase.storage
        .from(USER_IMAGES_BUCKET)
        .remove([data.storage_path]);
      if (fileError) throw fileError;
      const { error: rowError } = await supabase.from("user_images").delete().eq("id", id);
      if (rowError) throw rowError;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PHOTOS_KEY] }),
  });
}
