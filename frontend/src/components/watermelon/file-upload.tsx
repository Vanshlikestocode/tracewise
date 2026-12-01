"use client";

// Watermelon UI "file-upload" (registry.watermelon.sh/r/file-upload.json), adapted for Tracewise:
// the S3/Cloudinary/custom-API providers (which put API keys in the browser) are removed, the file
// goes to the caller via onFile, icons come from lucide (already a dependency), and colours follow
// the teal-ink palette. Drag state, validation and toast feedback are the registry component's.

import { useCallback, useRef, useState, type DragEvent, type ReactNode } from "react";
import { FileText, Loader2, UploadCloud } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export interface FileUploadProps {
  onFile: (file: File) => void;
  acceptedTypes?: string[];
  maxFileSize?: number; // MB; undefined = unknown, server still enforces
  busy?: boolean;
  title?: string;
  description?: ReactNode;
  actions?: ReactNode;
  /** Stacked layout for a narrow side panel. */
  compact?: boolean;
  className?: string;
}

export const formatFileSize = (bytes: number): string => {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
};

export default function FileUpload({
  onFile,
  acceptedTypes = [".log", ".txt"],
  maxFileSize,
  busy = false,
  title = "Drop a log file to analyze",
  description,
  actions,
  className,
  compact = false,
}: FileUploadProps) {
  const [isDragOver, setIsDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const validateFile = useCallback(
    (file: File): string | null => {
      if (maxFileSize && file.size > maxFileSize * 1024 * 1024) {
        return `${formatFileSize(file.size)}; this server accepts up to ${maxFileSize} MB per file`;
      }
      const ext = "." + (file.name.split(".").pop() ?? "").toLowerCase();
      if (file.name.includes(".") && !acceptedTypes.includes(ext)) {
        return `unsupported type; use ${acceptedTypes.join(", ")} plain-text logs`;
      }
      return null;
    },
    [maxFileSize, acceptedTypes],
  );

  const take = useCallback(
    (files: FileList | null) => {
      const file = files?.[0];
      if (!file || busy) return;
      const error = validateFile(file);
      if (error) {
        toast.error(`${file.name}: ${error}`);
        return;
      }
      toast.success(`${file.name} (${formatFileSize(file.size)}) received, analyzing…`);
      onFile(file);
    },
    [busy, onFile, validateFile],
  );

  return (
    <div
      onDrop={(e: DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        setIsDragOver(false);
        take(e.dataTransfer.files);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setIsDragOver(false);
      }}
      className={cn(
        "relative rounded-lg border border-dashed transition-colors", compact ? "p-5" : "p-8",
        isDragOver ? "border-signal bg-pine/40" : "border-line bg-surface hover:border-faint",
        className,
      )}
    >
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        accept={acceptedTypes.join(",")}
        onChange={(e) => {
          take(e.target.files);
          e.target.value = ""; // allow re-selecting the same file
        }}
      />
      <div className={compact ? "flex flex-col gap-4" : "flex flex-wrap items-center gap-6"}>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          aria-label="Choose a log file"
          className={cn(
            "grid place-items-center rounded-md border transition-colors", compact ? "h-10 w-10" : "h-14 w-14",
            isDragOver ? "border-signal text-signal" : "border-line bg-raised text-signal hover:border-faint",
          )}
        >
          <UploadCloud className={compact ? "h-5 w-5" : "h-7 w-7"} />
        </button>
        <div className="min-w-0 flex-1">
          <h2 className={compact ? "text-sm font-medium" : "text-lg font-medium"}>{title}</h2>
          <p className="mt-1 text-sm text-muted">{description}</p>
          <p className="mt-1 text-xs text-faint">
            {maxFileSize ? `Up to ${maxFileSize} MB · ` : ""}Supported: {acceptedTypes.join(", ")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="flex items-center gap-2 rounded-md border border-line bg-raised px-4 py-2.5 text-sm hover:border-faint disabled:opacity-50"
          >
            <FileText className="h-4 w-4" /> Choose file
          </button>
          {actions}
        </div>
      </div>
      {busy && (
        <div className="absolute inset-0 grid place-items-center rounded-lg bg-ink/80">
          <span className="flex items-center gap-2 text-sm text-muted">
            <Loader2 className="h-4 w-4 animate-spin text-signal" /> Uploading and analyzing…
          </span>
        </div>
      )}
    </div>
  );
}
