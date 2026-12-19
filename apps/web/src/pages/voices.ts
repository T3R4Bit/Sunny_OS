/** Voice names as the speech server writes them, and mixes of two. Free of React, for the tests. */

/** The first letter of one of Kokoro's voices is its language, the second who speaks. */
const LANGUAGES: Record<string, string> = {
  a: "American English",
  b: "British English",
  e: "Spanish",
  f: "French",
  h: "Hindi",
  i: "Italian",
  j: "Japanese",
  p: "Portuguese",
  z: "Mandarin",
};

/** Kokoro keeps the voices of its first version under names such as "af_v0bella". */
const FIRST = /^v0(?=[a-z]|$)/;

/** "bf_emma" is Emma, under British English. A name in another style is shown as it is. */
export function describeVoice(id: string): { name: string; group: string } {
  const match = /^([a-z])([fm])_(\w+)$/.exec(id);
  const language = match && LANGUAGES[match[1]!];
  if (!match || !language) return { name: id, group: "Other" };
  const group = `${language}, ${match[2] === "f" ? "female" : "male"}`;
  const first = FIRST.test(match[3]!);
  const words = (match[3]!.replace(FIRST, "") || "default")
    .split("_")
    .map((word) => word[0]!.toUpperCase() + word.slice(1));
  return { name: words.join(" ") + (first ? " (first version)" : ""), group };
}

/** Voices under their groups, in the order the languages are listed. */
export function groupVoices(ids: string[]): { group: string; voices: string[] }[] {
  const groups = new Map<string, string[]>();
  for (const id of [...ids].sort()) {
    const { group } = describeVoice(id);
    groups.set(group, [...(groups.get(group) ?? []), id]);
  }
  return [...groups].map(([group, voices]) => ({ group, voices }));
}

export interface Mix {
  main: string;
  /** The second voice, or nothing. */
  other: string;
  /** How much of the second voice, in percent. */
  share: number;
}

const PART = /^([^()+]+)(?:\((\d+(?:\.\d+)?)\))?$/;

/** A voice or a mix of two. Anything longer was written by hand and stays whole. */
export function parseMix(voice: string): Mix {
  const parts = voice.split("+").map((part) => PART.exec(part));
  const [one, two] = parts;
  if (parts.length === 2 && one && two) {
    const [first, second] = [Number(one[2] ?? 1), Number(two[2] ?? 1)];
    return {
      main: one[1]!,
      other: two[1]!,
      share: Math.round((100 * second) / (first + second)),
    };
  }
  return { main: voice, other: "", share: 30 };
}

export function writeMix({ main, other, share }: Mix): string {
  if (!other || other === main) return main;
  return `${main}(${100 - share})+${other}(${share})`;
}
