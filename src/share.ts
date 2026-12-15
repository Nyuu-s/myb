import type { BingoDef } from "./types.ts";

// The whole bingo lives in the URL fragment: #d=<prefix><base64url>
//   prefix "z" = deflate-raw compressed JSON, "j" = plain JSON (fallback)
// The fragment is never sent to the server, so static hosting is enough.

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

const canCompress = typeof CompressionStream !== "undefined";

export async function encodeDef(def: BingoDef): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(def));
  if (canCompress) return "z" + toBase64Url(await pipe(json, new CompressionStream("deflate-raw")));
  return "j" + toBase64Url(json);
}

export async function decodeDef(payload: string): Promise<BingoDef> {
  const kind = payload[0];
  let bytes = fromBase64Url(payload.slice(1));
  if (kind === "z") bytes = await pipe(bytes, new DecompressionStream("deflate-raw"));
  else if (kind !== "j") throw new Error("Unknown link format");
  const def = JSON.parse(new TextDecoder().decode(bytes)) as BingoDef;
  if (def?.v !== 1 || !Array.isArray(def.categories)) throw new Error("Invalid bingo data");
  return def;
}

/** Offline links live at /play (public even when the editor is private). */
export function shareUrl(payload: string): string {
  return `${location.origin}/play#d=${payload}`;
}

export function payloadFromHash(): string | null {
  const m = location.hash.match(/^#d=([A-Za-z0-9_-]+)$/);
  return m ? m[1] : null;
}

/** Short stable id for a bingo (FNV-1a of its payload), used as a storage key. */
export function bingoId(payload: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}
