"use client";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { useTranslation } from "@/lib/i18n/client";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronsDownUp,
  Highlighter,
  MessageSquare,
  PenLine,
  Shapes,
  Stamp,
  Type,
} from "lucide-react";

import { useTRPC } from "@karakeep/shared-react/trpc";
import { ZPdfAnnotation } from "@karakeep/shared/types/pdfAnnotations";

import { PDF_GOTO_PAGE_EVENT, PdfGotoPageDetail } from "./PdfViewer";

const MARKUP_TYPES = new Set([
  "highlight",
  "underline",
  "squiggly",
  "strikeout",
]);

function AnnotationIcon({ type }: { type: string }) {
  const className = "size-3.5 shrink-0";
  if (MARKUP_TYPES.has(type)) {
    return <Highlighter className={className} />;
  }
  switch (type) {
    case "freetext":
      return <Type className={className} />;
    case "ink":
      return <PenLine className={className} />;
    case "stamp":
      return <Stamp className={className} />;
    case "text":
      return <MessageSquare className={className} />;
    default:
      return <Shapes className={className} />;
  }
}

function AnnotationItem({
  annotation,
  onClick,
}: {
  annotation: ZPdfAnnotation;
  onClick: () => void;
}) {
  const { t } = useTranslation();
  const typeLabel = t(`preview.pdf.types.${annotation.type}`, {
    defaultValue: annotation.type,
  });
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full flex-col gap-1 rounded-md p-2 text-left hover:bg-accent"
    >
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <AnnotationIcon type={annotation.type} />
        {typeLabel}
        <span aria-hidden>·</span>
        {t("preview.pdf.page", { page: annotation.pageIndex + 1 })}
        {annotation.color && (
          <span
            className="ml-auto size-2.5 rounded-full border"
            // Arbitrary per-annotation color coming from the PDF itself.
            style={{ backgroundColor: annotation.color }}
          />
        )}
      </span>
      {annotation.text && (
        <span
          className="line-clamp-4 whitespace-pre-line break-words border-l-2 pl-2 text-sm"
          style={
            annotation.color ? { borderLeftColor: annotation.color } : undefined
          }
        >
          {annotation.text}
        </span>
      )}
      {annotation.note && (
        <span className="line-clamp-4 whitespace-pre-line break-words text-sm text-muted-foreground">
          {annotation.note}
        </span>
      )}
    </button>
  );
}

export default function PdfAnnotationsBox({
  bookmarkId,
}: {
  bookmarkId: string;
}) {
  const api = useTRPC();
  const { t } = useTranslation();

  const { data } = useQuery(
    api.pdfAnnotations.getForBookmark.queryOptions({ bookmarkId }),
  );

  if (!data || data.annotations.length === 0) {
    return null;
  }

  const gotoPage = (pageIndex: number) => {
    window.dispatchEvent(
      new CustomEvent<PdfGotoPageDetail>(PDF_GOTO_PAGE_EVENT, {
        detail: { bookmarkId, pageIndex },
      }),
    );
  };

  return (
    <Collapsible defaultOpen={true}>
      <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {t("preview.pdf.annotations_title", {
          count: data.annotations.length,
        })}
        <ChevronsDownUp className="size-4" />
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-1 py-3">
        {data.annotations.map((annotation) => (
          <AnnotationItem
            key={annotation.id}
            annotation={annotation}
            onClick={() => gotoPage(annotation.pageIndex)}
          />
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
}
