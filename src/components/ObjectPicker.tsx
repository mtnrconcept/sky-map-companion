import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { fullCatalog } from "@/lib/sky-search";

export interface PickedObject {
  key: string;
  name: string;
}

/** Choix d'un objet du catalogue par son nom ou son numéro. */
export function ObjectPicker({
  id,
  value,
  onChange,
}: {
  id: string;
  value: PickedObject | null;
  onChange: (object: PickedObject | null) => void;
}) {
  const [query, setQuery] = useState("");
  const catalog = useMemo(() => fullCatalog(new Date()), []);
  const wanted = query.trim().toLowerCase();
  const compact = wanted.replace(/\s+/g, "");
  const found = wanted
    ? catalog
        .filter(({ search }) => search.includes(wanted) || search.split(" ").includes(compact))
        .slice(0, 7)
    : [];

  if (value) {
    return (
      <div className="flex h-9 items-center justify-between rounded-md border border-input px-3 text-sm">
        {value.name}
        <button type="button" aria-label="Changer d'objet" onClick={() => onChange(null)}>
          <X className="size-4 text-muted-foreground" />
        </button>
      </div>
    );
  }
  return (
    <div>
      <Input
        id={id}
        autoComplete="off"
        placeholder="M42, Saturne, Andromède…"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {wanted && (
        <ul className="mt-1 rounded-md border border-border">
          {found.map((entry) => (
            <li key={entry.key}>
              <button
                type="button"
                className="flex w-full justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-accent"
                onClick={() => {
                  onChange({ key: entry.key, name: entry.name });
                  setQuery("");
                }}
              >
                {entry.name}
                <span className="text-muted-foreground">{entry.typeLabel}</span>
              </button>
            </li>
          ))}
          {!found.length && (
            <li className="px-3 py-2 text-sm text-muted-foreground">Aucun objet de ce nom.</li>
          )}
        </ul>
      )}
    </div>
  );
}
