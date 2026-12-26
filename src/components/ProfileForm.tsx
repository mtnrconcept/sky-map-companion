import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";

export interface EditableProfile {
  id: string;
  display_name: string | null;
  bio: string | null;
  location: string | null;
}

export function ProfileForm({ profile, onDone }: { profile: EditableProfile; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(profile.display_name ?? "");
  const [place, setPlace] = useState(profile.location ?? "");
  const [bio, setBio] = useState(profile.bio ?? "");

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("profiles")
        .update({
          display_name: name.trim() || null,
          location: place.trim() || null,
          bio: bio.trim() || null,
        })
        .eq("id", profile.id);
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Profil enregistré.");
      void queryClient.invalidateQueries({ queryKey: ["posts"] });
      await queryClient.invalidateQueries({ queryKey: ["profile", profile.id] });
      onDone();
    },
    onError: () => toast.error("Votre profil n'a pas pu être enregistré."),
  });

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!save.isPending) save.mutate();
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="profile-name">Nom affiché</Label>
        <Input
          id="profile-name"
          value={name}
          maxLength={60}
          autoComplete="nickname"
          placeholder="Astronome"
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="profile-place">Lieu d'observation</Label>
        <Input
          id="profile-place"
          value={place}
          maxLength={80}
          placeholder="Une ville ou une région"
          onChange={(event) => setPlace(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="profile-bio">Présentation</Label>
        <Textarea
          id="profile-bio"
          value={bio}
          maxLength={500}
          rows={3}
          placeholder="Votre instrument, vos objets préférés…"
          onChange={(event) => setBio(event.target.value)}
        />
      </div>
      <p className="text-xs text-muted-foreground">Ces informations sont visibles par tous.</p>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={save.isPending}>
          Enregistrer
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Annuler
        </Button>
      </div>
    </form>
  );
}
