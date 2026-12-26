import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MapPin, Pencil, Telescope, UserMinus, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { LoadError } from "@/components/LoadError";
import { ProfileForm } from "@/components/ProfileForm";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { throwUnlessDuplicate } from "@/lib/social";

interface MosaicStats {
  xp_total: number;
  pioneer_cells: number;
}

function FollowButton({ viewerId, userId }: { viewerId: string; userId: string }) {
  const queryClient = useQueryClient();
  const queryKey = ["is-following", viewerId, userId];
  const { data: following } = useQuery({
    queryKey,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("follows")
        .select("id")
        .eq("follower_id", viewerId)
        .eq("following_id", userId)
        .maybeSingle();
      if (error) throw error;
      return data !== null;
    },
  });
  const toggle = useMutation({
    mutationFn: async (follow: boolean) => {
      if (follow) {
        const { error } = await supabase
          .from("follows")
          .insert({ follower_id: viewerId, following_id: userId });
        throwUnlessDuplicate(error);
        return;
      }
      const { error } = await supabase
        .from("follows")
        .delete()
        .eq("follower_id", viewerId)
        .eq("following_id", userId);
      if (error) throw error;
    },
    onSuccess: (_, follow) => {
      queryClient.setQueryData(queryKey, follow);
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
      toast.success(follow ? "Vous suivez cet astronome !" : "Abonnement annulé.");
    },
    onError: () => toast.error("Votre abonnement n'a pas pu être modifié."),
  });

  return (
    <Button
      size="sm"
      variant={following ? "outline" : "default"}
      onClick={() => toggle.mutate(!following)}
      disabled={following === undefined || toggle.isPending}
    >
      {following ? <UserMinus aria-hidden="true" /> : <UserPlus aria-hidden="true" />}
      {following ? "Ne plus suivre" : "Suivre"}
    </Button>
  );
}

function Stat({ value, label }: { value: number | undefined; label: string }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-bold tabular-nums">{value?.toLocaleString("fr-FR") ?? "—"}</dd>
    </div>
  );
}

export function UserProfile({ userId }: { userId: string }) {
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
  const isOwnProfile = user?.id === userId;

  const profile = useQuery({
    queryKey: ["profile", userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select(
          "id, display_name, avatar_url, bio, location, followers_count, following_count, posts_count",
        )
        .eq("id", userId)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    retry: 1,
  });
  const { data: mosaic } = useQuery({
    queryKey: ["mosaic-stats", userId],
    queryFn: async () => {
      const response = await fetch(`/api/mosaic/stats?user_id=${encodeURIComponent(userId)}`);
      if (!response.ok) throw new Error("Statistiques mosaïque indisponibles");
      return ((await response.json()) as { stats: MosaicStats }).stats;
    },
    retry: 1,
  });

  if (profile.isError) {
    return (
      <LoadError
        message="Ce profil est indisponible pour le moment."
        onRetry={() => void profile.refetch()}
      />
    );
  }
  if (!profile.data) {
    return (
      <Card>
        <CardContent role="status" className="py-12 text-center text-sm text-muted-foreground">
          {profile.isPending ? "Chargement du profil…" : "Ce profil n'existe pas ou plus."}
        </CardContent>
      </Card>
    );
  }

  const { display_name, avatar_url, bio, location } = profile.data;
  return (
    <Card>
      <CardContent className="pt-6">
        {editing && isOwnProfile ? (
          <ProfileForm profile={profile.data} onDone={() => setEditing(false)} />
        ) : (
          <div className="flex items-start gap-4">
            <Avatar className="size-16 shrink-0">
              <AvatarImage src={avatar_url ?? undefined} alt="" />
              <AvatarFallback>
                <Telescope className="size-7" aria-hidden="true" />
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="truncate text-lg font-semibold">{display_name ?? "Astronome"}</h2>
                {isOwnProfile ? (
                  <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
                    <Pencil aria-hidden="true" /> Modifier
                  </Button>
                ) : (
                  user && <FollowButton viewerId={user.id} userId={userId} />
                )}
              </div>
              {location && (
                <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                  <MapPin className="size-3" aria-hidden="true" />
                  {location}
                </p>
              )}
              {bio && (
                <p className="mt-2 text-sm leading-relaxed break-words whitespace-pre-wrap text-muted-foreground">
                  {bio}
                </p>
              )}
              <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-3">
                <Stat value={profile.data.posts_count ?? 0} label="Publications" />
                <Stat value={profile.data.followers_count ?? 0} label="Abonnés" />
                <Stat value={profile.data.following_count ?? 0} label="Abonnements" />
                <Stat value={mosaic?.xp_total} label="XP céleste" />
                <Stat value={mosaic?.pioneer_cells} label="Cellules pionnières" />
              </dl>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
