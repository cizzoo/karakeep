import { z } from "zod";

import {
  zPdfAnnotationSchema,
  zSavePdfAnnotationsRequestSchema,
  zSavePdfAnnotationsResponseSchema,
} from "@karakeep/shared/types/pdfAnnotations";

import { createScopedAuthedProcedure, router } from "../index";
import { PdfAnnotations } from "../models/pdfAnnotations";
import { ensureBookmarkAccess, ensureBookmarkOwnership } from "./bookmarks";

// PDF annotations are a kind of highlight, so they share its API key scope.
const pdfAnnotationsProcedure = createScopedAuthedProcedure("highlights");

export const pdfAnnotationsAppRouter = router({
  getForBookmark: pdfAnnotationsProcedure
    .input(z.object({ bookmarkId: z.string() }))
    .output(z.object({ annotations: z.array(zPdfAnnotationSchema) }))
    .use(ensureBookmarkAccess)
    .query(async ({ input, ctx }) => {
      return {
        annotations: await PdfAnnotations.list(ctx, input.bookmarkId),
      };
    }),
  save: pdfAnnotationsProcedure
    .input(zSavePdfAnnotationsRequestSchema)
    .output(zSavePdfAnnotationsResponseSchema)
    .use(ensureBookmarkOwnership)
    .mutation(async ({ input, ctx }) => {
      return await PdfAnnotations.save(ctx, input);
    }),
});
