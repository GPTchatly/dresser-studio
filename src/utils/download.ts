// NEW: shared browser-local file export with URL cleanup after the download starts.
export function downloadFile(data: BlobPart, filename: string, type: string): void {
  const blob = new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}
export function safeFilename(name: string): string {
  return name.trim().replace(/[^a-zA-Z0-9_\-.]/g, '-').replace(/-+/g, '-').slice(0, 80) || 'dresser-project';
}
