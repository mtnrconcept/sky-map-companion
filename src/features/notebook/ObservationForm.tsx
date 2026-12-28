import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ObjectPicker, type PickedObject } from "@/components/ObjectPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toLocalInput } from "./local-input";
import { useObservations, type Observation } from "./useObservations";

export function ObservationForm({
  editing,
  onDone,
}: {
  editing: Observation | null;
  onDone: () => void;
}) {
  const { save } = useObservations();
  const [object, setObject] = useState<PickedObject | null>(
    editing && { key: editing.object_id, name: editing.object_name },
  );
  const [observedAt, setObservedAt] = useState(
    toLocalInput(editing ? new Date(editing.observed_at) : new Date()),
  );
  const [instrument, setInstrument] = useState(editing?.instrument ?? "");
  const [notes, setNotes] = useState(editing?.notes ?? "");
  const date = new Date(observedAt);
  const ready = object !== null && Number.isFinite(date.getTime());

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!object || !ready) return;
    save.mutate(
      {
        id: editing?.id ?? null,
        draft: {
          objectId: object.key,
          objectName: object.name,
          observedAt: date,
          instrument,
          notes,
        },
      },
      {
        onSuccess: () => {
          toast.success("Observation enregistrée");
          onDone();
        },
        onError: () => toast.error("L'observation n'a pas été enregistrée."),
      },
    );
  };

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border border-border bg-card/40 p-4">
      <div>
        <Label htmlFor="observation-object">Objet observé</Label>
        <ObjectPicker id="observation-object" value={object} onChange={setObject} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="observation-date">Date et heure</Label>
          <Input
            id="observation-date"
            type="datetime-local"
            required
            value={observedAt}
            onChange={(event) => setObservedAt(event.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="observation-instrument">Instrument (facultatif)</Label>
          <Input
            id="observation-instrument"
            maxLength={120}
            placeholder="Jumelles 10×50"
            value={instrument}
            onChange={(event) => setInstrument(event.target.value)}
          />
        </div>
      </div>
      <div>
        <Label htmlFor="observation-notes">Notes (facultatif)</Label>
        <Textarea
          id="observation-notes"
          rows={4}
          maxLength={4000}
          placeholder="Ce que vous avez vu, l'état du ciel…"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!ready || save.isPending}>
          Enregistrer
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Annuler
        </Button>
      </div>
    </form>
  );
}
