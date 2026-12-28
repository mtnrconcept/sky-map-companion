import { useRef, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Telescope } from "lucide-react";
import { toast } from "sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { preparePhoto } from "@/features/community/browser/prepare-photo";
import { USER_IMAGES_BUCKET } from "@/features/community/domain/photos";
import { PROFILE_KEY, publicImageUrl, usePublicProfile } from "@/features/community/hooks";
import { supabase } from "@/integrations/supabase/client";

interface Fields {
  display_name: string | null;
  bio: string | null;
  location: string | null;
  avatar_path: string | null;
}

export function ProfileForm({ userId }: { userId: string }) {
  const { data: profile, isError } = usePublicProfile(userId);
  if (isError) return <p className="text-sm text-destructive">Votre profil ne se charge pas.</p>;
  if (!profile) return <p className="text-sm text-muted-foreground">Chargement…</p>;
  return <ProfileFields userId={userId} initial={profile} />;
}

function ProfileFields({ userId, initial }: { userId: string; initial: Fields }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(initial.display_name ?? "");
  const [bio, setBio] = useState(initial.bio ?? "");
  const [location, setLocation] = useState(initial.location ?? "");
  const fileInput = useRef<HTMLInputElement>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: [PROFILE_KEY, userId] });

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("profiles")
        .update({
          display_name: name.trim() || null,
          bio: bio.trim() || null,
          location: location.trim() || null,
        })
        .eq("id", userId);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Profil enregistré");
      return refresh();
    },
    onError: () => toast.error("Le profil n'a pas été enregistré."),
  });

  const changeAvatar = useMutation({
    mutationFn: async (file: File | null) => {
      let path: string | null = null;
      if (file) {
        const image = await preparePhoto(file, 400);
        path = `${userId}/profil/${Date.now()}.jpg`;
        const { error } = await supabase.storage
          .from(USER_IMAGES_BUCKET)
          .upload(path, image, { contentType: "image/jpeg" });
        if (error) throw new Error("L'image n'a pas été envoyée.");
      }
      const { error } = await supabase
        .from("profiles")
        .update({ avatar_path: path })
        .eq("id", userId);
      if (error) throw new Error("L'image n'a pas été enregistrée.");
      // L'ancienne image ne sert plus : elle ne doit pas rester en ligne.
      if (initial.avatar_path) {
        await supabase.storage.from(USER_IMAGES_BUCKET).remove([initial.avatar_path]);
      }
    },
    onSuccess: refresh,
    onError: (reason) => toast.error(reason.message),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="flex items-center gap-4">
        <Avatar className="size-16">
          <AvatarImage src={publicImageUrl(initial.avatar_path)} alt="" />
          <AvatarFallback>
            <Telescope className="size-6" />
          </AvatarFallback>
        </Avatar>
        <input
          ref={fileInput}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          aria-label="Image de profil"
          tabIndex={-1}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) changeAvatar.mutate(file);
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={changeAvatar.isPending}
          onClick={() => fileInput.current?.click()}
        >
          {changeAvatar.isPending ? "Envoi…" : "Changer l'image"}
        </Button>
        {initial.avatar_path && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={changeAvatar.isPending}
            onClick={() => changeAvatar.mutate(null)}
          >
            Retirer
          </Button>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="profile-name">Pseudonyme</Label>
          <Input
            id="profile-name"
            value={name}
            maxLength={60}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="profile-location">Région (facultatif)</Label>
          <Input
            id="profile-location"
            value={location}
            maxLength={80}
            onChange={(event) => setLocation(event.target.value)}
          />
        </div>
      </div>
      <div>
        <Label htmlFor="profile-bio">Présentation (facultatif)</Label>
        <Textarea
          id="profile-bio"
          value={bio}
          maxLength={500}
          rows={3}
          onChange={(event) => setBio(event.target.value)}
        />
      </div>
      <p className="text-xs text-muted-foreground">Ces informations sont visibles par tous.</p>
      <Button type="submit" size="sm" disabled={save.isPending}>
        Enregistrer
      </Button>
    </form>
  );
}
