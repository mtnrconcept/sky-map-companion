import { supabase } from "@/integrations/supabase/client";

export interface FeedPost {
  id: string;
  user_id: string;
  display_name: string | null;
  avatar_url: string | null;
  content: string;
  object_name: string | null;
  image_ids: string[];
  likes_count: number;
  comments_count: number;
  shares_count: number;
  created_at: string;
  user_liked: boolean;
}

export interface FeedFilter {
  authorId?: string | undefined;
  postId?: string | undefined;
}

export interface PostComment {
  id: string;
  user_id: string;
  display_name: string | null;
  content: string;
  created_at: string;
}

export const POSTS_PER_PAGE = 20;

/** « Déjà fait » (contrainte d'unicité) n'est pas une erreur pour un j'aime, un abonnement ou un partage. */
export function throwUnlessDuplicate(error: { code?: string } | null) {
  if (error && error.code !== "23505") throw error;
}

async function fetchAuthors(ids: string[]) {
  if (ids.length === 0) return new Map<string, never>();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, display_name, avatar_url")
    .in("id", Array.from(new Set(ids)));
  if (error) throw error;
  return new Map(data.map((profile) => [profile.id, profile]));
}

/** Une page du fil, antérieure à `before`. La visibilité est décidée par la base (RLS). */
export async function fetchPosts(
  viewerId: string | null,
  { authorId, postId }: FeedFilter,
  before: string | null,
): Promise<FeedPost[]> {
  let query = supabase
    .from("posts")
    .select(
      "id, user_id, content, object_name, image_ids, likes_count, comments_count, shares_count, created_at",
    )
    .order("created_at", { ascending: false })
    .limit(POSTS_PER_PAGE);
  if (authorId) query = query.eq("user_id", authorId);
  if (postId) query = query.eq("id", postId);
  if (before) query = query.lt("created_at", before);
  const { data: posts, error } = await query;
  if (error) throw error;
  if (posts.length === 0) return [];

  const [authors, likes] = await Promise.all([
    fetchAuthors(posts.map((post) => post.user_id)),
    viewerId
      ? supabase
          .from("likes")
          .select("post_id")
          .eq("user_id", viewerId)
          .in(
            "post_id",
            posts.map((post) => post.id),
          )
      : null,
  ]);
  if (likes?.error) throw likes.error;
  const liked = new Set(likes?.data.map((like) => like.post_id));
  return posts.map((post) => ({
    ...post,
    image_ids: post.image_ids ?? [],
    likes_count: post.likes_count ?? 0,
    comments_count: post.comments_count ?? 0,
    shares_count: post.shares_count ?? 0,
    display_name: authors.get(post.user_id)?.display_name ?? null,
    avatar_url: authors.get(post.user_id)?.avatar_url ?? null,
    user_liked: liked.has(post.id),
  }));
}

/** Les commentaires les plus récents, dans l'ordre de lecture. */
export async function fetchComments(postId: string): Promise<PostComment[]> {
  const { data, error } = await supabase
    .from("comments")
    .select("id, user_id, content, created_at")
    .eq("post_id", postId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  const authors = await fetchAuthors(data.map((comment) => comment.user_id));
  return data.reverse().map((comment) => ({
    ...comment,
    display_name: authors.get(comment.user_id)?.display_name ?? null,
  }));
}
