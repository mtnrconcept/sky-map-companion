import { Link } from "@tanstack/react-router";
import { Telescope } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { timeAgo } from "../domain/dates";
import { publicImageUrl } from "../hooks";

export function Author({
  id,
  name,
  avatarPath,
  date,
}: {
  id: string;
  name: string | null;
  avatarPath: string | null;
  date: string;
}) {
  return (
    <Link
      to="/profil/$userId"
      params={{ userId: id }}
      className="flex min-w-0 items-center gap-3 text-left"
    >
      <Avatar className="size-9">
        <AvatarImage src={publicImageUrl(avatarPath)} alt="" />
        <AvatarFallback>
          <Telescope className="size-4" />
        </AvatarFallback>
      </Avatar>
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold hover:underline">
          {name ?? "Astronome"}
        </span>
        <span className="block text-xs text-muted-foreground">{timeAgo(date)}</span>
      </span>
    </Link>
  );
}
