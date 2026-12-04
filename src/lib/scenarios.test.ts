import { describe, expect, it } from "vitest";
import { layerId } from "./scenarios";

describe("layerId", () => {
  it("zero-pads SLR and storm", () => {
    expect(layerId("fldhazd", 25, 1)).toBe("fldhazd_slr025_w001");
  });
});
