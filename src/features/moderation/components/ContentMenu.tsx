import { useState } from "react";
import { Flag, MoreHorizontal, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ReportTarget } from "../domain/reports";
import { ReportDialog } from "./ReportDialog";

/** Supprimer ce qui est à soi, signaler ce qui est aux autres. */
export function ContentMenu({
  type,
  id,
  own,
  onDelete,
  className,
}: {
  type: ReportTarget;
  id: string;
  own: boolean;
  onDelete?: () => void;
  className?: string;
}) {
  const [reporting, setReporting] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className={className} aria-label="Plus d'actions">
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {own ? (
            <DropdownMenuItem
              onSelect={() => {
                if (window.confirm("Supprimer pour toujours ?")) onDelete?.();
              }}
            >
              <Trash2 className="size-4" />
              Supprimer
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => setReporting(true)}>
              <Flag className="size-4" />
              Signaler
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {reporting && <ReportDialog type={type} id={id} onClose={() => setReporting(false)} />}
    </>
  );
}
