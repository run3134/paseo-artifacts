import type { ArtifactFormat } from "../shared/contracts";

/** The Lucide icon of an artifact format. */
export function formatIcon(format: ArtifactFormat): string {
  if (format === "html") return "FileCode";
  if (format === "pdf") return "FileType";
  return "FileText";
}
