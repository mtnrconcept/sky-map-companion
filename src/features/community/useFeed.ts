import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { DATABASE_CONFIGURED } from "@/lib/database";
import type { Database } from "@/integrations/supabase/types";

export type Post = Database["public"]["Functions"]["get_community_feed"]["Returns"][number];

const FEED_KEY = "community-feed";
const COMMENTS_KEY = "community-comments";
const PAGE = 20;

/** Tout le fil, ou les publications d'une personne, ou une seule publication. */
export function useFeed(filter: { author?: string; post?: string } = {}) {
  const { user } = useAuth();
  return useInfiniteQuery({
    queryKey: [FEED_KEY, user?.id ?? null, filter.author ?? null, filter.post ?? null],
    enabled: DATABASE_CONFIGURED,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await supabase.rpc("get_community_feed", {
        p_limit: PAGE,
        ...(pageParam && { p_before: pageParam }),
        ...(filter.author && { p_author: filter.author }),
        ...(filter.post && { p_post: filter.post }),
      });
      if (error) throw error;
      return data;
    },
    getNextPageParam: (page) => (page.length < PAGE ? undefined : page.at(-1)?.created_at),
  });
}

export function useComments(postId: string, enabled: boolean) {
  return useQuery({
    queryKey: [COMMENTS_KEY, postId],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_post_comments", { p_post_id: postId });
      if (error) throw error;
      return data;
    },
  });
}

export interface NewPost {
  content: string;
  object: { key: string; name: string } | null;
  imageIds: string[];
}

export function useFeedActions() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const signedIn = () => {
    if (!user) throw new Error("Connexion requise");
    return user.id;
  };
  const onSuccess = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: [FEED_KEY] }),
      queryClient.invalidateQueries({ queryKey: [COMMENTS_KEY] }),
    ]);
  };

  const publish = useMutation({
    mutationFn: async ({ content, object, imageIds }: NewPost) => {
      const { error } = await supabase.from("posts").insert({
        user_id: signedIn(),
        content,
        object_id: object?.key ?? null,
        object_name: object?.name ?? null,
        image_ids: imageIds,
      });
      if (error) throw error;
    },
    onSuccess,
  });

  const removePost = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("posts").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess,
  });

  const like = useMutation({
    mutationFn: async (post: Post) => {
      const userId = signedIn();
      const { error } = post.user_liked
        ? await supabase.from("likes").delete().eq("post_id", post.post_id).eq("user_id", userId)
        : await supabase.from("likes").insert({ post_id: post.post_id, user_id: userId });
      if (error) throw error;
    },
    onSuccess,
  });

  const comment = useMutation({
    mutationFn: async ({ postId, content }: { postId: string; content: string }) => {
      const { error } = await supabase
        .from("comments")
        .insert({ post_id: postId, user_id: signedIn(), content });
      if (error) throw error;
    },
    onSuccess,
  });

  const removeComment = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("comments").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess,
  });

  return { user, publish, removePost, like, comment, removeComment };
}
