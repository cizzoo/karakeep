import { describe, expect, test } from "vitest";

import { toNewPdfAnnotation } from "./extractAnnotations";

describe("toNewPdfAnnotation", () => {
  test("highlights keep the overlaid text and comment", () => {
    expect(
      toNewPdfAnnotation(
        {
          subtype: "Highlight",
          rect: [1, 2, 3, 4],
          color: new Uint8ClampedArray([255, 200, 0]),
          contentsObj: { str: "  my comment " },
          overlaidText: "highlighted words",
        },
        3,
      ),
    ).toEqual({
      pageIndex: 3,
      type: "highlight",
      color: "#ffc800",
      text: "highlighted words",
      note: "my comment",
      rect: [1, 2, 3, 4],
    });
  });

  test("free text uses its lines as text and has no note", () => {
    expect(
      toNewPdfAnnotation(
        {
          subtype: "FreeText",
          rect: [0, 0, 10, 10],
          contentsObj: { str: "line 1\nline 2" },
          textContent: ["line 1", "line 2"],
        },
        0,
      ),
    ).toMatchObject({
      type: "freetext",
      color: null,
      text: "line 1\nline 2",
      note: null,
    });
  });

  test("structural annotations are ignored", () => {
    for (const subtype of ["Link", "Widget", "Popup"]) {
      expect(toNewPdfAnnotation({ subtype, rect: [0, 0, 1, 1] }, 0)).toBe(null);
    }
    expect(toNewPdfAnnotation({ subtype: "Ink" }, 0)).toBe(null);
  });
});
