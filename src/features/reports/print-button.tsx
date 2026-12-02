"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

export function PrintButton({
  label,
  variant = "outline",
}: {
  label: string;
  variant?: "default" | "outline";
}) {
  return (
    <Button
      type="button"
      variant={variant}
      className="h-auto min-h-10 max-w-full whitespace-normal print:hidden"
      onClick={() => window.print()}
    >
      <Printer aria-hidden="true" className="size-4 shrink-0" />
      <span>{label}</span>
    </Button>
  );
}
