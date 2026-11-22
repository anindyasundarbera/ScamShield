import type { ImageInput } from "../core/types.ts";

export const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const ALLOWED = ["image/jpeg", "image/png"] as const;

export type ImageCheck = { ok: true; mimeType: ImageInput["mimeType"] } | { ok: false; message: string };

export function validateImageFile(f: { type: string; size: number }): ImageCheck {
  if (!(ALLOWED as readonly string[]).includes(f.type)) return { ok: false, message: "Please choose a JPEG or PNG picture (a screenshot works well)." };
  if (f.size > MAX_IMAGE_BYTES) return { ok: false, message: "That picture is too big. Please choose one under 6 MB." };
  if (f.size === 0) return { ok: false, message: "That file is empty." };
  return { ok: true, mimeType: f.type as ImageInput["mimeType"] };
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function readImageInput(file: File): Promise<{ ok: true; image: ImageInput } | { ok: false; message: string }> {
  const v = validateImageFile(file);
  if (!v.ok) return v;
  const data = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
  return { ok: true, image: { mimeType: v.mimeType, data, name: file.name || "screenshot" } };
}
