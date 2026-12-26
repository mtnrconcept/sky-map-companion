import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import type { User } from "@supabase/supabase-js";
import { Heart, MessageCircle, Send, Share2, Telescope } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDelete } from "@/components/ConfirmDelete";
import { LoadError } from "@/components/LoadError";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { supabase } from "@/integrations/supabase/client";
import { fetchComments, throwUnlessDuplicate, type FeedPost } from "@/lib/social";
import { timeAgo } from "@/lib/time-ago";
import { cn } from "@/lib/utils";

const MAX_COMMENT_LENGTH = 1000;
const ANONYMOUS = "Astronome";

function PostImages({ imageIds }: { imageIds: string[] }) {
  const { data: images } = useQuery({
    queryKey: ["post-images", imageIds],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("user_images")
        .select("id, image_url, object_name")
        .in("id", imageIds)
        .limit(4);
      if (error) throw error;
      return data;
    },
  });
  if (!images?.length) return null;
  return (
    <div className={cn("grid gap-1.5", images.length > 1 && "grid-cols-2")}>
      {images.map((image) => (
        <img
          key={image.id}
          src={image.image_url}
          alt={image.object_name}
          loading="lazy"
          className="aspect-video w-full rounded-lg bg-muted object-cover"
        />
      ))}
    </div>
  );
}

function Comments({ postId, user }: { postId: string; user: User | null }) {
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ["comments", postId],
    queryFn: () => fetchComments(postId),
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["comments", postId] });
    void queryClient.invalidateQueries({ queryKey: ["posts"] });
  };
  const add = useMutation({
    mutationFn: async (author: User) => {
      const { error } = await supabase
        .from("comments")
        .insert({ post_id: postId, user_id: author.id, content: text.trim() });
      if (error) throw error;
    },
    onSuccess: () => {
      setText("");
      refresh();
    },
    onError: () => toast.error("Le commentaire n'a pas pu être envoyé."),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("comments").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: refresh,
    onError: () => toast.error("Le commentaire n'a pas pu être supprimé."),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (user && text.trim() && !add.isPending) add.mutate(user);
  };

  return (
    <div className="space-y-3 border-t pt-3">
      {isPending && <p className="text-xs text-muted-foreground">Chargement des commentaires…</p>}
      {isError && (
        <LoadError message="Les commentaires sont indisponibles." onRetry={() => void refetch()} />
      )}
      {data?.length === 0 && (
        <p className="text-xs text-muted-foreground">Aucun commentaire pour le moment.</p>
      )}
      <ul className="space-y-2">
        {data?.map((comment) => (
          <li key={comment.id} className="flex items-start gap-1 text-sm">
            <div className="min-w-0 rounded-lg bg-muted px-3 py-2">
              <p className="mb-0.5 text-xs text-muted-foreground">
                <Link
                  to="/profil/$userId"
                  params={{ userId: comment.user_id }}
                  className="font-medium hover:underline"
                >
                  {comment.display_name ?? ANONYMOUS}
                </Link>{" "}
                · {timeAgo(comment.created_at)}
              </p>
              <p className="break-words whitespace-pre-wrap">{comment.content}</p>
            </div>
            {user?.id === comment.user_id && (
              <ConfirmDelete
                label="Supprimer le commentaire"
                description="Il disparaîtra définitivement de la discussion."
                disabled={remove.isPending}
                onConfirm={() => remove.mutate(comment.id)}
              />
            )}
          </li>
        ))}
      </ul>
      {user ? (
        <form onSubmit={submit} className="flex gap-2">
          <Input
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={MAX_COMMENT_LENGTH}
            placeholder="Votre commentaire"
            aria-label="Votre commentaire"
            className="h-9 text-sm"
          />
          <Button
            type="submit"
            size="icon"
            aria-label="Envoyer le commentaire"
            disabled={!text.trim() || add.isPending}
          >
            <Send />
          </Button>
        </form>
      ) : (
        <p className="text-xs text-muted-foreground">
          <Link to="/auth" className="text-primary underline">
            Connectez-vous
          </Link>{" "}
          pour commenter.
        </p>
      )}
    </div>
  );
}

/** Partage natif du téléphone, sinon copie du lien. Renvoie faux si la personne annule. */
async function shareLink(url: string): Promise<boolean> {
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: "Observation — Carte du Ciel", url });
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return false;
    }
  }
  await navigator.clipboard.writeText(url);
  toast.success("Lien copié dans le presse-papiers.");
  return true;
}

export function PostCard({ post, user }: { post: FeedPost; user: User | null }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [showComments, setShowComments] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["posts"] });

  const like = useMutation({
    mutationFn: async (viewer: User) => {
      if (post.user_liked) {
        const { error } = await supabase
          .from("likes")
          .delete()
          .eq("post_id", post.id)
          .eq("user_id", viewer.id);
        if (error) throw error;
        return;
      }
      const { error } = await supabase
        .from("likes")
        .insert({ post_id: post.id, user_id: viewer.id });
      throwUnlessDuplicate(error);
    },
    onSuccess: refresh,
    onError: () => toast.error("Votre réaction n'a pas pu être enregistrée."),
  });

  const share = useMutation({
    mutationFn: async () => {
      const shared = await shareLink(`${window.location.origin}/communaute?post=${post.id}`);
      if (!shared || !user) return;
      const { error } = await supabase
        .from("shares")
        .insert({ post_id: post.id, user_id: user.id });
      // Le lien est déjà partagé : seul le compteur manquerait.
      if (!error) await refresh();
    },
    onError: () => toast.error("Le lien n'a pas pu être copié."),
  });

  const remove = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("posts").delete().eq("id", post.id);
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Publication supprimée.");
      await Promise.all([refresh(), queryClient.invalidateQueries({ queryKey: ["profile"] })]);
    },
    onError: () => toast.error("La publication n'a pas pu être supprimée."),
  });

  const toggleLike = () => {
    if (user) return like.mutate(user);
    toast("Connectez-vous pour aimer une publication.", {
      action: { label: "Se connecter", onClick: () => void navigate({ to: "/auth" }) },
    });
  };

  const author = post.display_name ?? ANONYMOUS;
  return (
    <Card>
      <CardHeader className="flex-row items-start gap-3 space-y-0 pb-3">
        <Avatar className="size-9">
          <AvatarImage src={post.avatar_url ?? undefined} alt="" />
          <AvatarFallback>
            <Telescope className="size-4" aria-hidden="true" />
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <Link
            to="/profil/$userId"
            params={{ userId: post.user_id }}
            className="block truncate text-sm font-semibold hover:underline"
          >
            {author}
          </Link>
          <time dateTime={post.created_at} className="text-xs text-muted-foreground">
            {timeAgo(post.created_at)}
          </time>
        </div>
        {user?.id === post.user_id && (
          <ConfirmDelete
            label="Supprimer la publication"
            description="Ses commentaires et réactions seront supprimés avec elle. Cette action est définitive."
            disabled={remove.isPending}
            onConfirm={() => remove.mutate()}
          />
        )}
      </CardHeader>

      <CardContent className="space-y-3">
        <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{post.content}</p>
        {post.object_name && (
          <p className="flex items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm font-medium">
            <Telescope className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            {post.object_name}
          </p>
        )}
        {post.image_ids.length > 0 && <PostImages imageIds={post.image_ids} />}
        <Separator />
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className={cn("tabular-nums", post.user_liked && "text-red-500 hover:text-red-400")}
            aria-pressed={post.user_liked}
            aria-label={`J'aime (${post.likes_count})`}
            onClick={toggleLike}
            disabled={like.isPending}
          >
            <Heart className={cn(post.user_liked && "fill-current")} />
            {post.likes_count}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="tabular-nums"
            aria-expanded={showComments}
            aria-label={`Commentaires (${post.comments_count})`}
            onClick={() => setShowComments((shown) => !shown)}
          >
            <MessageCircle />
            {post.comments_count}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="tabular-nums"
            aria-label={`Partager (${post.shares_count})`}
            onClick={() => share.mutate()}
            disabled={share.isPending}
          >
            <Share2 />
            {post.shares_count}
          </Button>
        </div>
        {showComments && <Comments postId={post.id} user={user} />}
      </CardContent>
    </Card>
  );
}
