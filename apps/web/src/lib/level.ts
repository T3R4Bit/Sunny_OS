/**
 * How much louder to play a piece of speech. Kokoro's voices are up to 13 dB apart and well below
 * the level of music or a video, so each piece is brought to one level.
 */

/** The level speech is brought to, as the average of its samples' squares, rooted. */
const TARGET = 0.12;
/** Quieter than this is a pause between words, which says nothing about the voice. */
const PAUSE = 0.005;
/** Four times is 12 dB. More would bring up the noise of a bad recording. */
const MOST = 4;
/** Samples looked at together: about a twentieth of a second. */
const WINDOW = 2048;

export function gainFor(samples: Float32Array): number {
  let sum = 0;
  let counted = 0;
  for (let start = 0; start < samples.length; start += WINDOW) {
    const end = Math.min(start + WINDOW, samples.length);
    let part = 0;
    for (let i = start; i < end; i++) part += samples[i]! ** 2;
    if (part / (end - start) < PAUSE ** 2) continue;
    sum += part;
    counted += end - start;
  }
  return counted ? Math.min(MOST, TARGET / Math.sqrt(sum / counted)) : 1;
}
