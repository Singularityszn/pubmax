function downloadImage(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * Share the card, or download it. `navigator.share` is the first thing called,
 * because iOS refuses a share that comes after an await in the tap. A closed
 * sheet is a choice; a refused one falls back to the download.
 */
export async function shareOrDownloadImage(file: File, title: string): Promise<"idle" | "saved"> {
  if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return "saved";
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return "idle";
      // NotAllowedError and the rest: the download still saves the card.
    }
  }
  downloadImage(file);
  return "saved";
}
