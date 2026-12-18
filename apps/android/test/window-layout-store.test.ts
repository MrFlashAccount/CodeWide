import { describe, expect, it } from "vitest";

import { windowLayoutSnapshot } from "../src/native/window-layout";

describe("window layout projection", () => {
  it("preserves live dimensions while the desktop breakpoint stays unchanged", () => {
    expect(windowLayoutSnapshot({ height: 700, width: 1000 })).toEqual({
      desktop: true,
      fontScale: 1,
      height: 700,
      measurementRevision: "1:1",
      scale: 1,
      width: 1000,
    });
    expect(windowLayoutSnapshot({ height: 700, width: 1400 }).desktop).toBe(true);
  });

  it("switches layout modes after rotation or compact window resize", () => {
    expect(windowLayoutSnapshot({ height: 800, width: 1200 }).desktop).toBe(true);
    expect(windowLayoutSnapshot({ height: 800, width: 400 }).desktop).toBe(false);
    expect(windowLayoutSnapshot({ height: 360, width: 800 }).desktop).toBe(true);
    expect(windowLayoutSnapshot({ height: 360, width: 700 }).desktop).toBe(false);
  });

  it("changes measurement revision when Samsung windowed mode changes density without resizing", () => {
    const fullscreen = windowLayoutSnapshot({ fontScale: 3, height: 700, scale: 3, width: 1000 });
    const windowed = windowLayoutSnapshot({ fontScale: 2.6, height: 700, scale: 2, width: 1000 });

    expect(windowed.desktop).toBe(fullscreen.desktop);
    expect(windowed.measurementRevision).not.toBe(fullscreen.measurementRevision);
    expect(windowed).toMatchObject({ fontScale: 2.6, scale: 2 });
  });
});
