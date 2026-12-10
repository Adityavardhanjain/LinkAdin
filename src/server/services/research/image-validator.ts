import type { ExtractedImage } from "./extract";

export interface ValidatedImage extends ExtractedImage {
  width: number;
  height: number;
  format: "png" | "jpeg" | "gif";
}

export interface ParsedImageHeader {
  format: "png" | "jpeg" | "gif" | "webp" | "unknown";
  width: number;
  height: number;
}

/**
 * Parses pixel width, height, and container format directly from the first few KB
 * of an image buffer (PNG, JPEG, GIF, WebP) with zero external dependencies.
 */
export function parseImageHeaderDimensions(buf: Uint8Array): ParsedImageHeader | null {
  if (buf.length < 10) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR at offset 8..24
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width > 0 && height > 0) return { format: "png", width, height };
    return null;
  }

  // GIF: "GIF87a" or "GIF89a"
  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const width = view.getUint16(6, true);
    const height = view.getUint16(8, true);
    if (width > 0 && height > 0) return { format: "gif", width, height };
    return null;
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    buf.length >= 16 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { format: "webp", width: 0, height: 0 };
  }

  // JPEG: FF D8 ... scan SOFn markers
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    while (offset + 4 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset++;
        continue;
      }
      while (offset < buf.length && buf[offset] === 0xff) offset++;
      if (offset >= buf.length) break;
      const marker = buf[offset];
      offset++;

      // Standalone markers without payload length
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS

      if (offset + 2 > buf.length) break;
      const segLen = view.getUint16(offset, false);
      if (segLen < 2) break;

      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof) {
        if (offset + 7 > buf.length) break;
        const height = view.getUint16(offset + 3, false);
        const width = view.getUint16(offset + 5, false);
        if (width > 0 && height > 0) return { format: "jpeg", width, height };
        return null;
      }
      offset += segLen;
    }
  }

  return null;
}

/**
 * Rejects low-resolution thumbnails, tiny icons, skinny horizontal banner strips,
 * and tall sidebar widgets so LinkedIn posts never carry ugly or blurry media.
 */
export function isCleanEditorialImageDimension(width: number, height: number): boolean {
  if (width < 520 || height < 280) return false;
  const ratio = width / height;
  if (ratio < 0.62 || ratio > 2.4) return false;
  return true;
}

async function readUpToBytes(res: Response, maxBytes: number): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const merged = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    merged.set(c, pos);
    pos += c.byteLength;
  }
  return merged;
}

/**
 * Probes candidate image URLs using the same Accept header as LinkedIn upload
 * (`image/jpeg,image/png,image/gif`), confirming HTTP 200/206, LinkedIn-supported
 * binary format, and clean display dimensions.
 */
export async function validateCandidateImages(
  candidates: ExtractedImage[],
  userAgent: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ValidatedImage[]> {
  const checked = await Promise.all(
    candidates.slice(0, 8).map(async (img): Promise<ValidatedImage | null> => {
      try {
        const res = await fetchImpl(img.url, {
          headers: {
            accept: "image/jpeg,image/png,image/gif",
            range: "bytes=0-65535",
            "user-agent": userAgent,
          },
          redirect: "follow",
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) return null;
        const ct = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
        if (ct && !ct.startsWith("image/")) return null;
        if (ct === "image/webp" || ct === "image/avif" || ct === "image/svg+xml") return null;

        const clHeader = Number(res.headers.get("content-length") ?? 0);
        // Full response < 10 KB is almost certainly an icon, badge, or placeholder
        if (res.status === 200 && clHeader > 0 && clHeader < 10_240) return null;

        const headBytes = await readUpToBytes(res, 65_536);
        if (res.status === 200 && headBytes.byteLength < 10_240) return null;

        const parsed = parseImageHeaderDimensions(headBytes);
        if (!parsed || (parsed.format !== "png" && parsed.format !== "jpeg" && parsed.format !== "gif")) {
          return null;
        }
        if (!isCleanEditorialImageDimension(parsed.width, parsed.height)) {
          return null;
        }
        return {
          ...img,
          url: res.url || img.url,
          width: parsed.width,
          height: parsed.height,
          format: parsed.format,
        };
      } catch {
        return null;
      }
    }),
  );

  const valid = checked.filter((x): x is ValidatedImage => x !== null);

  // Rank high-resolution article figures/diagrams and crisp large photos ahead of small previews.
  return valid.sort((a, b) => {
    const score = (v: ValidatedImage) =>
      (v.source === "figure" ? 15 : 10) +
      (v.width >= 1000 ? 12 : v.width >= 720 ? 6 : 0) +
      (v.alt.length >= 12 ? 4 : 0);
    return score(b) - score(a);
  });
}
