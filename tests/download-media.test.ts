import { expect, test } from "bun:test";
import { effectiveQuality } from "../src/features/downloads/media";

test("the preview respects the resolution limit", () => {
  expect(effectiveQuality("720p", [1080, 360, 480])).toBe("480p");
  expect(effectiveQuality("720p", [1080])).toBeUndefined();
});

test("best quality and explicit resolution are supported", () => {
  expect(effectiveQuality("best", [360, 1080, 720])).toBe("1080p");
  expect(effectiveQuality("720p", [1080, 480], 1080)).toBe("1080p");
  expect(effectiveQuality("720p", [1080, 480], 2160)).toBe("480p");
});
