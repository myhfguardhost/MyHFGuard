import { useEffect, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";

export default function AdminConfirmDialog({
  open,
  title,
  description,
  actionLabel,
  typeToConfirm,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  actionLabel: string;
  typeToConfirm?: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState("");

  useEffect(() => {
    if (open) setTyped("");
  }, [open]);

  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent className="border-slate-200 bg-white text-slate-900">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className="text-slate-600">{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {typeToConfirm && (
          <Input
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            placeholder={typeToConfirm}
            aria-label={`Type ${typeToConfirm} to confirm`}
            autoComplete="off"
            className="bg-white"
          />
        )}
        <AlertDialogFooter>
          <AlertDialogCancel className="border-slate-300 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900">Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={onConfirm}
            disabled={Boolean(typeToConfirm) && typed !== typeToConfirm}
            className="bg-red-600 text-white hover:bg-red-700"
          >
            {actionLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
