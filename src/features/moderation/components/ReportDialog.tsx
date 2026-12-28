import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { REPORT_REASONS, type ReportReason, type ReportTarget } from "../domain/reports";

const REASONS = Object.keys(REPORT_REASONS) as ReportReason[];
const ALREADY_REPORTED = "23505";

export function ReportDialog({
  type,
  id,
  onClose,
}: {
  type: ReportTarget;
  id: string;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState("");
  const report = useMutation({
    mutationFn: async () => {
      if (!user || !reason) throw new Error("Signalement incomplet");
      const { error } = await supabase.from("content_reports").insert({
        reporter_id: user.id,
        target_type: type,
        target_id: id,
        reason,
        details: details.trim() || null,
      });
      if (error && error.code !== ALREADY_REPORTED) throw error;
    },
    onSuccess: () => {
      toast.success("Merci. Une personne va regarder ce contenu.");
      onClose();
    },
    onError: () => toast.error("Le signalement n'est pas parti. Réessayez."),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Signaler</DialogTitle>
          <DialogDescription>L'auteur ne saura pas que cela vient de vous.</DialogDescription>
        </DialogHeader>
        <RadioGroup
          aria-label="Raison"
          onValueChange={(value) =>
            setReason(REASONS.find((candidate) => candidate === value) ?? null)
          }
        >
          {REASONS.map((value) => (
            <div key={value} className="flex items-center gap-3">
              <RadioGroupItem id={`reason-${value}`} value={value} />
              <Label htmlFor={`reason-${value}`} className="font-normal">
                {REPORT_REASONS[value]}
              </Label>
            </div>
          ))}
        </RadioGroup>
        <div>
          <Label htmlFor="report-details">Précisions (facultatif)</Label>
          <Textarea
            id="report-details"
            rows={3}
            maxLength={1000}
            value={details}
            onChange={(event) => setDetails(event.target.value)}
          />
        </div>
        <Button disabled={!reason || report.isPending} onClick={() => report.mutate()}>
          Envoyer
        </Button>
      </DialogContent>
    </Dialog>
  );
}
