import { describe, expect, it } from "vitest";
import { DATA_URL } from "./links";

describe("DATA_URL", () => {
  it("points at Point Blue's download page over https", () => {
    expect(new URL(DATA_URL).protocol).toBe("https:");
    expect(new URL(DATA_URL).hostname).toBe("data.pointblue.org");
  });
});
