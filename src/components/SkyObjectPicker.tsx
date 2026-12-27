import { useState } from "react";
import { ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { SkyObject } from "@/lib/sky-objects";
import { findByName } from "@/lib/sky-search";

const SUGGESTIONS = ["Lune", "Jupiter", "Saturne", "M31", "M42", "M45"];

export function SkyObjectPicker({
  value,
  onChange,
}: {
  value: SkyObject | null;
  onChange: (object: SkyObject) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [today] = useState(() => new Date());
  const results = query.trim()
    ? findByName(query, today, 20)
    : SUGGESTIONS.flatMap((name) => findByName(name, today, 1));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label="Objet photographié"
          className="w-full justify-between font-normal sm:w-80"
        >
          <span className="truncate">{value?.name ?? "Quel objet avez-vous photographié ?"}</span>
          <ChevronsUpDown className="opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder="Nom ou numéro : Saturne, M31…"
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            <CommandEmpty>Aucun objet à ce nom.</CommandEmpty>
            {results.map((object) => (
              <CommandItem
                key={object.key}
                value={object.key}
                onSelect={() => {
                  onChange(object);
                  setOpen(false);
                }}
              >
                <span className="truncate">{object.name}</span>
                <span className="ml-auto truncate text-xs text-muted-foreground">
                  {object.subtitle}
                </span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
