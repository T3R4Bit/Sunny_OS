import { describe, expect, it } from "vitest";
import { describeVoice, groupVoices, parseMix, writeMix } from "./voices";

describe("voices", () => {
  it("reads who speaks from Kokoro's names and leaves others alone", () => {
    expect(describeVoice("bf_emma")).toEqual({ name: "Emma", group: "British English, female" });
    expect(describeVoice("am_goodall_inno").name).toBe("Goodall Inno");
    expect(describeVoice("af_v0bella").name).toBe("Bella (first version)");
    expect(describeVoice("af_v0").name).toBe("Default (first version)");
    for (const id of ["alloy", "xf_odd", "en_US-amy"]) {
      expect(describeVoice(id)).toEqual({ name: id, group: "Other" });
    }
  });

  it("lists them by language", () => {
    expect(groupVoices(["bm_george", "af_heart", "af_bella"])).toEqual([
      { group: "American English, female", voices: ["af_bella", "af_heart"] },
      { group: "British English, male", voices: ["bm_george"] },
    ]);
  });

  it("reads a mix and writes it back", () => {
    expect(parseMix("af_heart")).toMatchObject({ main: "af_heart", other: "" });
    expect(parseMix("af_bella(2)+af_heart(1)")).toEqual({
      main: "af_bella",
      other: "af_heart",
      share: 33,
    });
    const mix = { main: "af_bella", other: "bf_emma", share: 40 };
    expect(writeMix(mix)).toBe("af_bella(60)+bf_emma(40)");
    expect(parseMix(writeMix(mix))).toEqual(mix);
    expect(writeMix({ ...mix, other: "" })).toBe("af_bella");
    expect(writeMix({ ...mix, other: "af_bella" })).toBe("af_bella");
  });

  it("keeps a mix of three as it was written", () => {
    const three = "af_bella+af_heart+bf_emma(2)";
    expect(writeMix(parseMix(three))).toBe(three);
  });
});
