import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Heart, MessageCircle, Send, Share2, Telescope } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ContentMenu } from "@/features/moderation/components/ContentMenu";
import { supabase } from "@/integrations/supabase/client";
import { findSkyObject } from "@/lib/sky-objects";
import { useSky } from "@/lib/sky-store";
import { cn } from "@/lib/utils";
import { describeCommunityError } from "../domain/dates";
import { publicImageUrl } from "../hooks";
import { useComments, useFeedActions, type Post } from "../useFeed";
import { Author } from "./Author";

function PostImages({ ids }: { ids: string[] }) {
  const { data: images } = useQuery({
    queryKey: ["post-images", ids],
    enabled: ids.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("user_images")
        .select("id, storage_path, object_name")
        .in("id", ids);
      if (error) throw error;
      return data;
    },
  });
  if (!images?.length) return null;
  return (
    <div className={cn("grid gap-1.5", images.length > 1 && "grid-cols-2")}>
      {images.map((image) => (
        <a
          key={image.id}
          href={publicImageUrl(image.storage_path)}
          target="_blank"
          rel="noreferrer"
        >
          <img
            src={publicImageUrl(image.storage_path)}
            alt={image.object_name}
            loading="lazy"
            className="max-h-[28rem] w-full rounded-lg bg-black object-contain"
          />
        </a>
      ))}
    </div>
  );
}

function Comments({ postId }: { postId: string }) {
  const { user, comment, removeComment } = useFeedActions();
  const { data: comments, isError } = useComments(postId, true);
  const [text, setText] = useState("");
  const send = (event: FormEvent) => {
    event.preventDefault();
    const content = text.trim();
    if (!content) return;
    comment.mutate(
      { postId, content },
      {
        onSuccess: () => setText(""),
        onError: (reason) =>
          toast.error(describeCommunityError(reason, "Le commentaire n'est pas parti.")),
      },
    );
  };
  return (
    <div className="space-y-4 border-t border-border/60 pt-4">
      {isError && <p className="text-sm text-destructive">Les commentaires ne se chargent pas.</p>}
      {comments?.map((entry) => (
        <div key={entry.id}>
          <div className="flex items-center justify-between gap-2">
            <Author
              id={entry.user_id}
              name={entry.display_name}
              avatarPath={entry.avatar_path}
              date={entry.created_at}
            />
            {user && (
              <ContentMenu
                type="comment"
                id={entry.id}
                own={user.id === entry.user_id}
                onDelete={() =>
                  removeComment.mutate(entry.id, {
                    onError: () => toast.error("Le commentaire n'a pas été supprimé."),
                  })
                }
              />
            )}
          </div>
          <p className="mt-1 ml-12 text-sm leading-relaxed whitespace-pre-wrap">{entry.content}</p>
          {entry.hidden && <HiddenNotice />}
        </div>
      ))}
      {user ? (
        <form onSubmit={send} className="flex gap-2">
          <Input
            aria-label="Votre commentaire"
            placeholder="Votre commentaire"
            maxLength={1000}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <Button
            type="submit"
            size="icon"
            aria-label="Envoyer"
            disabled={!text.trim() || comment.isPending}
          >
            <Send className="size-4" />
          </Button>
        </form>
      ) : (
        <Link to="/auth" search={{ retour: "/communaute" }} className="text-sm text-primary">
          Se connecter pour répondre
        </Link>
      )}
    </div>
  );
}

function HiddenNotice() {
  return (
    <p className="text-xs text-muted-foreground">
      Masqué après des signalements. Vous seul le voyez, en attendant une décision.
    </p>
  );
}

export function PostCard({ post, openComments = false }: { post: Post; openComments?: boolean }) {
  const { user, like, removePost } = useFeedActions();
  const { select, setTarget, date } = useSky();
  const navigate = useNavigate();
  const [commenting, setCommenting] = useState(openComments);

  const share = async () => {
    try {
      await navigator.clipboard.writeText(
        `${location.origin}/communaute?publication=${post.post_id}`,
      );
    } catch {
      toast.error("Le lien n'a pas pu être copié.");
      return;
    }
    toast.success("Lien copié");
    // Un second partage est refusé par la base : il ne compte simplement pas.
    if (user) await supabase.from("shares").insert({ post_id: post.post_id, user_id: user.id });
  };

  const openObject = () => {
    if (!post.object_id || !findSkyObject(post.object_id, date)) return;
    select(post.object_id);
    setTarget(post.object_id);
    void navigate({ to: "/" });
  };

  return (
    <Card>
      <CardContent className="space-y-4 pt-5">
        <div className="flex items-center justify-between gap-2">
          <Author
            id={post.author_id}
            name={post.display_name}
            avatarPath={post.avatar_path}
            date={post.created_at}
          />
          {user && (
            <ContentMenu
              type="post"
              id={post.post_id}
              own={user.id === post.author_id}
              onDelete={() =>
                removePost.mutate(post.post_id, {
                  onError: () => toast.error("La publication n'a pas été supprimée."),
                })
              }
            />
          )}
        </div>
        <p className="text-sm leading-relaxed whitespace-pre-wrap">{post.content}</p>
        {post.hidden && <HiddenNotice />}
        <PostImages ids={post.image_ids} />
        {post.object_name && (
          <button
            onClick={openObject}
            className="flex items-center gap-2 text-sm text-primary hover:underline"
          >
            <Telescope className="size-4" />
            Voir {post.object_name} sur la carte
          </button>
        )}
        <div className="-ml-3 flex gap-1">
          <Button
            variant="ghost"
            size="sm"
            aria-label={post.user_liked ? "Ne plus aimer" : "Aimer"}
            aria-pressed={post.user_liked}
            disabled={!user || like.isPending}
            onClick={() =>
              like.mutate(post, { onError: () => toast.error("Action impossible. Réessayez.") })
            }
          >
            <Heart className={cn("size-4", post.user_liked && "fill-current text-primary")} />
            {post.likes_count}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Commentaires"
            aria-expanded={commenting}
            onClick={() => setCommenting(!commenting)}
          >
            <MessageCircle className="size-4" />
            {post.comments_count}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Copier le lien"
            onClick={() => void share()}
          >
            <Share2 className="size-4" />
            {post.shares_count}
          </Button>
        </div>
        {commenting && <Comments postId={post.post_id} />}
      </CardContent>
    </Card>
  );
}
