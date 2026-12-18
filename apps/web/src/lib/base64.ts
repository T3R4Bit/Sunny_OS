/** Files and sound as text, which is all the desktop app passes between its window and core. */

export async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let out = "";
  for (let i = 0; i < bytes.length; i += 32_768) {
    out += String.fromCharCode(...bytes.subarray(i, i + 32_768));
  }
  return btoa(out);
}

export const fromBase64 = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
