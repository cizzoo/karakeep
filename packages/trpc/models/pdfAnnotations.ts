import { TRPCError } from "@trpc/server";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";

import {
  assets,
  AssetTypes,
  bookmarkAssets,
  pdfAnnotations,
} from "@karakeep/db/schema";
import { deleteAsset } from "@karakeep/shared-server";
import {
  zPdfAnnotationRectSchema,
  ZPdfAnnotation,
  zSavePdfAnnotationsRequestSchema,
} from "@karakeep/shared/types/pdfAnnotations";

import { AuthedContext } from "..";

const INSERT_CHUNK_SIZE = 500;

type DBPdfAnnotation = typeof pdfAnnotations.$inferSelect;

function toZod(row: DBPdfAnnotation): ZPdfAnnotation {
  const rect = zPdfAnnotationRectSchema.safeParse(JSON.parse(row.rect));
  return {
    id: row.id,
    bookmarkId: row.bookmarkId,
    assetId: row.assetId,
    pageIndex: row.pageIndex,
    type: row.type,
    color: row.color,
    text: row.text,
    note: row.note,
    rect: rect.success ? rect.data : [0, 0, 0, 0],
    createdAt: row.createdAt,
  };
}

// Reading order: by page, then top to bottom (PDF y grows upwards), then
// left to right.
function compareAnnotations(a: ZPdfAnnotation, b: ZPdfAnnotation) {
  return (
    a.pageIndex - b.pageIndex || b.rect[3] - a.rect[3] || a.rect[0] - b.rect[0]
  );
}

export class PdfAnnotations {
  static async list(
    ctx: AuthedContext,
    bookmarkId: string,
  ): Promise<ZPdfAnnotation[]> {
    const rows = await ctx.db.query.pdfAnnotations.findMany({
      where: eq(pdfAnnotations.bookmarkId, bookmarkId),
    });
    return rows.map(toZod).sort(compareAnnotations);
  }

  /**
   * Resolves which PDF of the bookmark `assetId` is: the bookmark's own file
   * (asset bookmarks) or the archived PDF of a link bookmark.
   */
  private static async resolveTarget(
    ctx: AuthedContext,
    bookmarkId: string,
    assetId: string,
  ) {
    const oldAsset = await ctx.db.query.assets.findFirst({
      where: and(eq(assets.id, assetId), eq(assets.bookmarkId, bookmarkId)),
    });
    if (oldAsset?.assetType === AssetTypes.BOOKMARK_ASSET) {
      const bookmarkAsset = await ctx.db.query.bookmarkAssets.findFirst({
        where: eq(bookmarkAssets.id, bookmarkId),
      });
      if (
        bookmarkAsset?.assetType === "pdf" &&
        bookmarkAsset.assetId === assetId
      ) {
        return { kind: "bookmarkAsset" as const, oldAsset };
      }
    }
    if (oldAsset?.assetType === AssetTypes.LINK_PDF) {
      return { kind: "linkPdf" as const, oldAsset };
    }
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "This asset is not a PDF of this bookmark",
    });
  }

  static async save(
    ctx: AuthedContext,
    input: z.infer<typeof zSavePdfAnnotationsRequestSchema>,
  ): Promise<{ assetId: string; annotations: ZPdfAnnotation[] }> {
    const { bookmarkId, assetId, newAssetId } = input;
    const target = await PdfAnnotations.resolveTarget(ctx, bookmarkId, assetId);

    const newAsset = await ctx.db.query.assets.findFirst({
      where: and(
        eq(assets.id, newAssetId),
        eq(assets.userId, ctx.user.id),
        // Fresh uploads (POST /api/assets) are UNKNOWN until attached.
        inArray(assets.assetType, [
          AssetTypes.UNKNOWN,
          AssetTypes.USER_UPLOADED,
        ]),
        isNull(assets.bookmarkId),
      ),
    });
    if (!newAsset) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "The new PDF must be a freshly uploaded, unattached asset",
      });
    }
    if (newAsset.contentType !== "application/pdf") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "The new asset is not a PDF",
      });
    }

    // The first time a PDF is saved, keep the untouched file around so the
    // user can always get it back. Later saves just replace the file.
    const existingOriginal = await ctx.db.query.assets.findFirst({
      where: and(
        eq(assets.bookmarkId, bookmarkId),
        eq(assets.assetType, AssetTypes.ORIGINAL_PDF),
      ),
    });
    const keepOldAsOriginal = !existingOriginal;

    ctx.db.transaction((tx) => {
      if (keepOldAsOriginal) {
        tx.update(assets)
          .set({ assetType: AssetTypes.ORIGINAL_PDF })
          .where(eq(assets.id, assetId))
          .run();
      } else {
        tx.delete(assets).where(eq(assets.id, assetId)).run();
      }
      tx.update(assets)
        .set({
          bookmarkId,
          assetType: target.oldAsset.assetType,
          fileName: target.oldAsset.fileName ?? newAsset.fileName,
        })
        .where(eq(assets.id, newAssetId))
        .run();
      if (target.kind === "bookmarkAsset") {
        tx.update(bookmarkAssets)
          .set({ assetId: newAssetId })
          .where(eq(bookmarkAssets.id, bookmarkId))
          .run();
      }
      tx.delete(pdfAnnotations)
        .where(eq(pdfAnnotations.bookmarkId, bookmarkId))
        .run();
      const rows = input.annotations.map((a) => ({
        bookmarkId,
        userId: ctx.user.id,
        assetId: newAssetId,
        pageIndex: a.pageIndex,
        type: a.type,
        color: a.color ?? null,
        text: a.text || null,
        note: a.note || null,
        rect: JSON.stringify(a.rect),
      }));
      // Chunked to stay well below SQLite's bound-parameter limit.
      for (let i = 0; i < rows.length; i += INSERT_CHUNK_SIZE) {
        tx.insert(pdfAnnotations)
          .values(rows.slice(i, i + INSERT_CHUNK_SIZE))
          .run();
      }
    });

    if (!keepOldAsOriginal) {
      await deleteAsset({ userId: ctx.user.id, assetId }).catch(() => ({}));
    }

    return {
      assetId: newAssetId,
      annotations: await PdfAnnotations.list(ctx, bookmarkId),
    };
  }
}
