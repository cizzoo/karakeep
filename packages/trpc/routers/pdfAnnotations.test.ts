import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";

import { assets, AssetTypes, bookmarkAssets } from "@karakeep/db/schema";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import { ZNewPdfAnnotation } from "@karakeep/shared/types/pdfAnnotations";

import type { CustomTestContext } from "../testUtils";
import { defaultBeforeEach } from "../testUtils";

beforeEach<CustomTestContext>(defaultBeforeEach(true));

const highlight: ZNewPdfAnnotation = {
  pageIndex: 1,
  type: "highlight",
  color: "#ffff00",
  text: "some highlighted text",
  note: "a comment",
  rect: [10, 500, 200, 520],
};

const drawing: ZNewPdfAnnotation = {
  pageIndex: 0,
  type: "ink",
  color: null,
  text: null,
  note: null,
  rect: [0, 0, 50, 50],
};

async function setup({ apiCallers, db }: CustomTestContext) {
  const userId = await apiCallers[0].users.whoami().then((u) => u.id);
  const uploadPdf = async (id: string) => {
    // Same shape as an upload through POST /api/assets.
    await db.insert(assets).values({
      id,
      assetType: AssetTypes.UNKNOWN,
      contentType: "application/pdf",
      fileName: `${id}.pdf`,
      userId,
    });
  };
  await uploadPdf("original");
  const bookmark = await apiCallers[0].bookmarks.createBookmark({
    type: BookmarkTypes.ASSET,
    assetType: "pdf",
    assetId: "original",
    fileName: "paper.pdf",
  });
  return { userId, bookmark, uploadPdf };
}

describe("PDF annotations routes", () => {
  test<CustomTestContext>("save replaces the PDF and keeps the original", async (ctx) => {
    const { apiCallers, db } = ctx;
    const { bookmark, uploadPdf } = await setup(ctx);
    const api = apiCallers[0].pdfAnnotations;

    await uploadPdf("v1");
    const res = await api.save({
      bookmarkId: bookmark.id,
      assetId: "original",
      newAssetId: "v1",
      annotations: [highlight, drawing],
    });
    expect(res.assetId).toBe("v1");
    // Sorted in reading order.
    expect(res.annotations.map((a) => a.type)).toEqual(["ink", "highlight"]);
    expect(res.annotations[1]).toMatchObject({ ...highlight, assetId: "v1" });

    const b = await apiCallers[0].bookmarks.getBookmark({
      bookmarkId: bookmark.id,
    });
    expect(b.content.type === BookmarkTypes.ASSET && b.content.assetId).toBe(
      "v1",
    );
    expect(b.assets.map((a) => [a.id, a.assetType]).sort()).toEqual([
      ["original", "originalPdf"],
      ["v1", "bookmarkAsset"],
    ]);

    // A second save replaces the current version but keeps the original.
    await uploadPdf("v2");
    const res2 = await api.save({
      bookmarkId: bookmark.id,
      assetId: "v1",
      newAssetId: "v2",
      annotations: [drawing],
    });
    expect(res2.annotations).toHaveLength(1);
    expect(
      await db.query.assets.findFirst({ where: eq(assets.id, "v1") }),
    ).toBeUndefined();
    const ba = await db.query.bookmarkAssets.findFirst({
      where: eq(bookmarkAssets.id, bookmark.id),
    });
    expect(ba?.assetId).toBe("v2");
    const v2 = await db.query.assets.findFirst({ where: eq(assets.id, "v2") });
    expect(v2).toMatchObject({
      bookmarkId: bookmark.id,
      assetType: AssetTypes.BOOKMARK_ASSET,
    });

    expect(
      (await api.getForBookmark({ bookmarkId: bookmark.id })).annotations,
    ).toHaveLength(1);
  });

  test<CustomTestContext>("save works on archived PDFs of links", async (ctx) => {
    const { apiCallers, db } = ctx;
    const { userId, uploadPdf } = await setup(ctx);
    const link = await apiCallers[0].bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url: "https://example.com/paper",
    });
    await db.insert(assets).values({
      id: "linkpdf",
      assetType: AssetTypes.LINK_PDF,
      contentType: "application/pdf",
      bookmarkId: link.id,
      userId,
    });
    await uploadPdf("annotated");
    await apiCallers[0].pdfAnnotations.save({
      bookmarkId: link.id,
      assetId: "linkpdf",
      newAssetId: "annotated",
      annotations: [highlight],
    });
    const b = await apiCallers[0].bookmarks.getBookmark({
      bookmarkId: link.id,
    });
    expect(b.content.type === BookmarkTypes.LINK && b.content.pdfAssetId).toBe(
      "annotated",
    );
  });

  test<CustomTestContext>("save rejects invalid assets", async (ctx) => {
    const { apiCallers, db } = ctx;
    const { userId, bookmark, uploadPdf } = await setup(ctx);
    const api = apiCallers[0].pdfAnnotations;

    // Not the PDF of this bookmark.
    await uploadPdf("v1");
    await expect(
      api.save({
        bookmarkId: bookmark.id,
        assetId: "v1",
        newAssetId: "v1",
        annotations: [],
      }),
    ).rejects.toThrow(/not a PDF of this bookmark/);

    // New asset is not a PDF.
    await db.insert(assets).values({
      id: "image",
      assetType: AssetTypes.USER_UPLOADED,
      contentType: "image/png",
      userId,
    });
    await expect(
      api.save({
        bookmarkId: bookmark.id,
        assetId: "original",
        newAssetId: "image",
        annotations: [],
      }),
    ).rejects.toThrow(/not a PDF/);

    // New asset belongs to another user.
    const otherUserId = await apiCallers[1].users.whoami().then((u) => u.id);
    await db.insert(assets).values({
      id: "foreign",
      assetType: AssetTypes.USER_UPLOADED,
      contentType: "application/pdf",
      userId: otherUserId,
    });
    await expect(
      api.save({
        bookmarkId: bookmark.id,
        assetId: "original",
        newAssetId: "foreign",
        annotations: [],
      }),
    ).rejects.toThrow(/freshly uploaded/);

    // Another user can't save on this bookmark.
    await expect(
      apiCallers[1].pdfAnnotations.save({
        bookmarkId: bookmark.id,
        assetId: "original",
        newAssetId: "foreign",
        annotations: [],
      }),
    ).rejects.toThrow();
  });
});
