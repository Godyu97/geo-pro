const headers = { "Cache-Control": "private, no-store", Vary: "Cookie, Accept-Language" };

export function attachmentDisposition(fileName: string) {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replaceAll('"', "_") || "report";
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/** File download responses stay private. A denial has a status and no body. */
export function reportSnapshotFileResponse(body: string | null, status: number, extra: Record<string, string> = {}) {
  return new Response(body, { status, headers: { ...headers, ...extra } });
}
