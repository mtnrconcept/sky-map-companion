import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Telescope, MapPin, UserPlus, UserMinus, Settings, Sparkles, Grid3X3 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { PROFILE_KEY, publicImageUrl, usePublicProfile } from "@/features/community/hooks";
import { ContentMenu } from "@/features/moderation/components/ContentMenu";
import { Link } from "@tanstack/react-router";

export function UserProfile({ userId }: { userId: string }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isOwnProfile = user?.id === userId;

  const { data: profile, isLoading, isError } = usePublicProfile(userId);

  const { data: isFollowing } = useQuery({
    queryKey: ["is-following", user?.id, userId],
    queryFn: async () => {
      if (!user) return false;
      const { data, error } = await supabase
        .from("follows")
        .select("id")
        .eq("follower_id", user.id)
        .eq("following_id", userId)
        .maybeSingle();
      if (error) throw error;
      return !!data;
    },
    enabled: !!user && !isOwnProfile,
  });

  const { data: mosaicStats } = useQuery({
    queryKey: ["mosaic-stats", userId],
    queryFn: async () => {
      const response = await fetch(`/api/mosaic/stats?user_id=${encodeURIComponent(userId)}`);
      if (!response.ok) throw new Error("Statistiques mosaïque indisponibles");
      return ((await response.json()) as { stats: { xp_total: number; pioneer_cells: number } })
        .stats;
    },
  });

  const followMutation = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Non authentifié");
      const { error } = isFollowing
        ? await supabase
            .from("follows")
            .delete()
            .eq("follower_id", user.id)
            .eq("following_id", userId)
        : await supabase.from("follows").insert({ follower_id: user.id, following_id: userId });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["is-following"] });
      queryClient.invalidateQueries({ queryKey: [PROFILE_KEY, userId] });
      toast.success(isFollowing ? "Vous ne suivez plus ce membre." : "Vous suivez ce membre.");
    },
    onError: () => toast.error("Action impossible."),
  });

  if (isLoading) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          Chargement…
        </CardContent>
      </Card>
    );
  }

  if (!profile) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          {isError ? "Le profil ne se charge pas." : "Profil introuvable."}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardContent className="pt-6">
        <div className="flex items-start gap-4">
          <Avatar className="size-16 shrink-0">
            <AvatarImage src={publicImageUrl(profile.avatar_path)} alt="" />
            <AvatarFallback className="text-lg">
              <Telescope className="size-7" />
            </AvatarFallback>
          </Avatar>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="truncate text-lg font-semibold">
                {profile.display_name ?? "Astronome"}
              </h2>

              {isOwnProfile ? (
                <Button variant="outline" size="sm" className="gap-1.5" asChild>
                  <Link to="/compte">
                    <Settings className="size-3.5" />
                    Modifier
                  </Link>
                </Button>
              ) : user ? (
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant={isFollowing ? "outline" : "default"}
                    className="gap-1.5"
                    onClick={() => followMutation.mutate()}
                    disabled={followMutation.isPending}
                  >
                    {isFollowing ? (
                      <>
                        <UserMinus className="size-3.5" />
                        Ne plus suivre
                      </>
                    ) : (
                      <>
                        <UserPlus className="size-3.5" />
                        Suivre
                      </>
                    )}
                  </Button>
                  <ContentMenu type="profile" id={userId} own={false} />
                </div>
              ) : null}
            </div>

            {profile.location && (
              <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                <MapPin className="size-3" />
                {profile.location}
              </p>
            )}

            {profile.bio && (
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{profile.bio}</p>
            )}

            <div className="mt-3 flex flex-wrap gap-4">
              <div className="text-center">
                <p className="tabular-nums text-lg font-bold">{profile.posts_count}</p>
                <p className="text-xs text-muted-foreground">Publications</p>
              </div>
              <div className="text-center">
                <p className="tabular-nums text-lg font-bold">{profile.followers_count}</p>
                <p className="text-xs text-muted-foreground">Abonnés</p>
              </div>
              <div className="text-center">
                <p className="flex items-center justify-center gap-1 tabular-nums text-lg font-bold text-amber-400">
                  <Sparkles className="size-3.5" /> {mosaicStats?.xp_total ?? 0}
                </p>
                <p className="text-xs text-muted-foreground">XP céleste</p>
              </div>
              <div className="text-center">
                <p className="flex items-center justify-center gap-1 tabular-nums text-lg font-bold text-cyan-400">
                  <Grid3X3 className="size-3.5" /> {mosaicStats?.pioneer_cells ?? 0}
                </p>
                <p className="text-xs text-muted-foreground">Cellules pionnières</p>
              </div>
              <div className="text-center">
                <p className="tabular-nums text-lg font-bold">{profile.following_count}</p>
                <p className="text-xs text-muted-foreground">Abonnements</p>
              </div>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
