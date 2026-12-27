import { useState } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { User } from "@supabase/supabase-js";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { LoadError } from "@/components/LoadError";
import { PostCard } from "@/components/PostCard";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { fetchPosts, POSTS_PER_PAGE, type FeedFilter } from "@/lib/social";

const MAX_POST_LENGTH = 2000;

export function PostList({ filter, emptyMessage }: { filter: FeedFilter; emptyMessage: string }) {
  const { user, loading } = useAuth();
  const posts = useInfiniteQuery({
    queryKey: ["posts", filter, user?.id ?? null],
    queryFn: ({ pageParam }) => fetchPosts(user?.id ?? null, filter, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (page) =>
      page.length === POSTS_PER_PAGE ? (page.at(-1)?.created_at ?? null) : null,
    enabled: !loading,
    refetchInterval: 60_000,
    retry: 1,
  });

  if (posts.isPending) {
    return (
      <p
        role="status"
        className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground"
      >
        <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Chargement des publications…
      </p>
    );
  }
  if (!posts.data) {
    return (
      <LoadError
        message="Les publications sont indisponibles pour le moment."
        onRetry={() => void posts.refetch()}
      />
    );
  }

  const items = posts.data.pages.flat();
  if (items.length === 0) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          {emptyMessage}
        </CardContent>
      </Card>
    );
  }
  return (
    <div className="space-y-4">
      {items.map((post) => (
        <PostCard key={post.id} post={post} user={user} />
      ))}
      {posts.hasNextPage && (
        <Button
          variant="outline"
          className="w-full"
          disabled={posts.isFetchingNextPage}
          onClick={() => void posts.fetchNextPage()}
        >
          Afficher plus de publications
        </Button>
      )}
    </div>
  );
}

function Composer({ user }: { user: User }) {
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const publish = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("posts")
        .insert({ user_id: user.id, content: text.trim() });
      if (error) throw error;
    },
    onSuccess: () => {
      setText("");
      void queryClient.invalidateQueries({ queryKey: ["posts"] });
      toast.success("Publication partagée !");
    },
    onError: () => toast.error("Votre publication n'a pas pu être envoyée."),
  });

  return (
    <Card>
      <CardContent className="pt-4">
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim() && !publish.isPending) publish.mutate();
          }}
        >
          <Textarea
            aria-label="Votre publication"
            placeholder="Partagez votre dernière observation, une question, une découverte…"
            value={text}
            maxLength={MAX_POST_LENGTH}
            onChange={(event) => setText(event.target.value)}
            rows={3}
            className="resize-none"
          />
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              Visible par tous · {text.length} / {MAX_POST_LENGTH}
            </p>
            <Button type="submit" size="sm" disabled={!text.trim() || publish.isPending}>
              Publier
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function SocialFeed({ postId }: { postId?: string | undefined }) {
  const { user, loading } = useAuth();

  if (postId) {
    return (
      <div className="space-y-4">
        <Button asChild variant="outline" size="sm">
          <Link to="/communaute">Voir tout le fil</Link>
        </Button>
        <PostList
          filter={{ postId }}
          emptyMessage="Cette publication a été supprimée ou n'est pas publique."
        />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {user ? (
        <Composer user={user} />
      ) : (
        !loading && (
          <Card>
            <CardContent className="py-6 text-center text-sm text-muted-foreground">
              <Link to="/auth" className="text-primary underline">
                Connectez-vous
              </Link>{" "}
              pour publier et échanger avec la communauté.
            </CardContent>
          </Card>
        )
      )}
      <PostList
        filter={{}}
        emptyMessage="Aucune publication pour le moment. Soyez la première personne à partager une observation !"
      />
    </div>
  );
}
