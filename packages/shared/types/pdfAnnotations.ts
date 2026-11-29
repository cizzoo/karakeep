import { z } from "zod";

export const MAX_PDF_ANNOTATIONS_PER_SAVE = 5000;

export const zPdfAnnotationRectSchema = z.tuple([
  z.number(),
  z.number(),
  z.number(),
  z.number(),
]);

export const zNewPdfAnnotationSchema = z.object({
  pageIndex: z.number().int().min(0),
  type: z.string().min(1).max(32),
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .nullish(),
  text: z.string().max(20_000).nullish(),
  note: z.string().max(20_000).nullish(),
  rect: zPdfAnnotationRectSchema,
});
export type ZNewPdfAnnotation = z.infer<typeof zNewPdfAnnotationSchema>;

export const zPdfAnnotationSchema = zNewPdfAnnotationSchema.extend({
  id: z.string(),
  bookmarkId: z.string(),
  assetId: z.string(),
  color: z.string().nullable(),
  text: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.date(),
});
export type ZPdfAnnotation = z.infer<typeof zPdfAnnotationSchema>;

export const zSavePdfAnnotationsRequestSchema = z.object({
  bookmarkId: z.string(),
  // The PDF asset that was open in the viewer.
  assetId: z.string(),
  // A freshly uploaded asset holding the PDF with the annotations written in.
  newAssetId: z.string(),
  annotations: z
    .array(zNewPdfAnnotationSchema)
    .max(MAX_PDF_ANNOTATIONS_PER_SAVE),
});

export const zSavePdfAnnotationsResponseSchema = z.object({
  assetId: z.string(),
  annotations: z.array(zPdfAnnotationSchema),
});
