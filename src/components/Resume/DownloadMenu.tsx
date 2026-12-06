"use client";

// DownloadMenu — one "Download" button with PDF first and LaTeX second.
import { FileCode, FileText } from "lucide-react";
import { DropdownMenu, DropdownMenuItem } from "@astryxdesign/core/DropdownMenu";

interface DownloadMenuProps {
  onPdf: () => void;
  onTex: () => void;
  disabled?: boolean;
  /** Primary (filled) button instead of the secondary one. */
  primary?: boolean;
  label?: string;
  /** Open the menu above the button. */
  up?: boolean;
}

export default function DownloadMenu({ onPdf, onTex, disabled = false, primary = false, label = "Download", up = false }: DownloadMenuProps) {
  return (
    <DropdownMenu
      button={{ label, variant: primary ? "primary" : "secondary", isDisabled: disabled }}
      placement={up ? "above" : "below"}
      alignment="end"
      menuWidth={224}
    >
      <DropdownMenuItem icon={FileText} label="PDF" description="Ready to send" onClick={onPdf} />
      <DropdownMenuItem icon={FileCode} label="LaTeX (.tex)" description="Edit in Overleaf" onClick={onTex} />
    </DropdownMenu>
  );
}
