import { useId, useRef, useState, type ReactNode } from "react";
import { Upload } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ACCEPTED_FRAMES,
  contributionMetadataSchema,
  frameFileProblem,
  type ContributionMetadata,
} from "@/features/astrostack/domain/contribution-metadata";
import type { AstroUploadDraft } from "@/hooks/useAstroStack";
import { cn } from "@/lib/utils";

const FRAME_TYPES = [
  { value: "light", hint: "pose sur l'objet", color: "text-blue-400" },
  { value: "dark", hint: "capuchon fermé, même réglage", color: "text-red-400" },
  { value: "flat", hint: "fond uniforme", color: "text-yellow-400" },
  { value: "bias", hint: "pose la plus courte", color: "text-purple-400" },
] as const;

/** Champs facultatifs, dans l'ordre d'affichage. */
const TEXT_FIELDS = [
  { key: "telescope", label: "Télescope", placeholder: "Ex. SW 200/1000" },
  { key: "camera", label: "Caméra", placeholder: "Ex. ASI294MC" },
] as const;
const NUMBER_FIELDS = [
  { key: "focal_length_mm", label: "Focale (mm)", placeholder: "1000" },
  { key: "aperture_mm", label: "Ouverture (mm)", placeholder: "200" },
  { key: "pixel_size_um", label: "Taille des pixels (µm)", placeholder: "4,63" },
  { key: "exposure_s", label: "Pose (s)", placeholder: "300" },
  { key: "gain", label: "Gain (nombre entier)", placeholder: "120" },
  { key: "temperature_c", label: "Température du capteur (°C)", placeholder: "-10" },
] as const;

type FieldKey = (typeof TEXT_FIELDS)[number]["key"] | (typeof NUMBER_FIELDS)[number]["key"];
const FIELD_LABELS = new Map<string, string>(
  [...TEXT_FIELDS, ...NUMBER_FIELDS].map(({ key, label }) => [key, label]),
);

const FILTERS = ["L", "R", "G", "B", "Ha", "OIII", "SII", "Hbeta", "UV", "IR"];
const NO_FILTER = "aucun";
const LICENCE_REQUIRED = "Acceptez d'abord la licence de diffusion ci-dessus.";

export function AstroUploadZone({
  objectId,
  onUpload,
}: {
  objectId: string;
  onUpload: (drafts: AstroUploadDraft[]) => void;
}) {
  const formId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [frameType, setFrameType] = useState<ContributionMetadata["frame_type"]>("light");
  const [fields, setFields] = useState<Partial<Record<FieldKey, string>>>({});
  const [filter, setFilter] = useState(NO_FILTER);
  const [binning, setBinning] = useState("1");
  const [licence, setLicence] = useState<ContributionMetadata["licence_code"]>("CC-BY-4.0");
  const [accepted, setAccepted] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);

  const submit = (files: FileList | null) => {
    if (!files?.length) return;
    if (!accepted) return setProblems([LICENCE_REQUIRED]);

    const filled = Object.entries(fields).filter(([, value]) => value.trim());
    const metadata = contributionMetadataSchema.safeParse({
      object_id: objectId,
      frame_type: frameType,
      licence_code: licence,
      binning: Number(binning),
      ...(filter === NO_FILTER ? {} : { filter_name: filter }),
      ...Object.fromEntries(
        filled.map(([key, value]) => [
          key,
          TEXT_FIELDS.some((field) => field.key === key)
            ? value.trim()
            : Number(value.replace(",", ".")),
        ]),
      ),
    });
    if (!metadata.success) {
      const invalid = new Set(metadata.error.issues.map(({ path }) => String(path[0])));
      return setProblems(
        Array.from(invalid, (key) => `${FIELD_LABELS.get(key) ?? key} : valeur invalide.`),
      );
    }

    const candidates = Array.from(files);
    const refused = candidates.flatMap((file) => frameFileProblem(file) ?? []);
    setProblems(refused);
    const drafts = candidates
      .filter((file) => frameFileProblem(file) === null)
      .map((file) => ({ ...metadata.data, file }));
    if (drafts.length > 0) onUpload(drafts);
  };

  const field = (key: FieldKey, label: string, placeholder: string, numeric: boolean) => (
    <Field key={key} label={label} htmlFor={`${formId}-${key}`}>
      <Input
        id={`${formId}-${key}`}
        inputMode={numeric ? (key === "temperature_c" ? "text" : "decimal") : undefined}
        maxLength={200}
        placeholder={placeholder}
        value={fields[key] ?? ""}
        onChange={(event) => setFields((current) => ({ ...current, [key]: event.target.value }))}
        className="h-9 text-sm"
      />
    </Field>
  );

  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Type de pose</legend>
        <div className="grid grid-cols-2 gap-2">
          {FRAME_TYPES.map((type) => (
            <button
              key={type.value}
              type="button"
              aria-pressed={frameType === type.value}
              onClick={() => setFrameType(type.value)}
              className={cn(
                "rounded-lg border px-3 py-2 text-left text-xs transition-colors",
                frameType === type.value
                  ? "border-primary bg-primary/10"
                  : "border-border bg-card hover:border-primary/50",
              )}
            >
              <span className={cn("block font-mono font-bold", type.color)}>
                {type.value.toUpperCase()}
              </span>
              <span className="text-muted-foreground">{type.hint}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <details>
        <summary className="cursor-pointer text-sm text-muted-foreground select-none hover:text-foreground">
          Matériel et réglages (facultatif)
        </summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {TEXT_FIELDS.map(({ key, label, placeholder }) => field(key, label, placeholder, false))}
          {NUMBER_FIELDS.map(({ key, label, placeholder }) => field(key, label, placeholder, true))}
          <Field label="Filtre" htmlFor={`${formId}-filter`}>
            <Select value={filter} onValueChange={setFilter}>
              <SelectTrigger id={`${formId}-filter`} className="h-9 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_FILTER}>Aucun</SelectItem>
                {FILTERS.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Binning" htmlFor={`${formId}-binning`}>
            <Select value={binning} onValueChange={setBinning}>
              <SelectTrigger id={`${formId}-binning`} className="h-9 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["1", "2", "3", "4"].map((size) => (
                  <SelectItem key={size} value={size}>
                    {size} × {size}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
      </details>

      <div className="space-y-2 rounded-lg border border-border p-3">
        <Label htmlFor={`${formId}-licence`}>Licence de diffusion</Label>
        <Select value={licence} onValueChange={(value) => setLicence(value as typeof licence)}>
          <SelectTrigger id={`${formId}-licence`} className="h-9 text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="CC-BY-4.0">CC BY 4.0 — attribution</SelectItem>
            <SelectItem value="CC-BY-SA-4.0">CC BY-SA 4.0 — attribution et partage</SelectItem>
            <SelectItem value="CC0-1.0">CC0 1.0 — domaine public</SelectItem>
          </SelectContent>
        </Select>
        <label className="flex items-start gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={accepted}
            onChange={(event) => {
              setAccepted(event.target.checked);
              setProblems([]);
            }}
            className="mt-0.5 size-4 shrink-0 accent-primary"
          />
          Je confirme détenir les droits et autoriser l’intégration des dérivés validés dans la
          mosaïque.
        </label>
      </div>

      <button
        type="button"
        onClick={() => (accepted ? inputRef.current?.click() : setProblems([LICENCE_REQUIRED]))}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          submit(event.dataTransfer.files);
        }}
        className={cn(
          "flex w-full flex-col items-center gap-1 rounded-xl border-2 border-dashed p-8 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          dragging
            ? "border-primary bg-primary/10"
            : "border-border bg-muted/20 hover:border-primary/50",
        )}
      >
        <Upload className="mb-2 size-7 text-muted-foreground" aria-hidden="true" />
        <span className="text-sm font-medium">
          Choisir ou déposer vos {frameType.toUpperCase()} de {objectId}
        </span>
        <span className="text-xs text-muted-foreground">
          FITS, RAW, TIFF, PNG ou JPEG · 5 Gio par fichier
        </span>
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ACCEPTED_FRAMES}
        aria-label={`Poses de ${objectId}`}
        tabIndex={-1}
        className="sr-only"
        onChange={(event) => {
          submit(event.target.files);
          // Permet de choisir à nouveau les mêmes fichiers.
          event.target.value = "";
        }}
      />
      {problems.length > 0 && (
        <ul role="alert" className="space-y-1 text-sm text-destructive">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={htmlFor} className="text-xs">
        {label}
      </Label>
      {children}
    </div>
  );
}
