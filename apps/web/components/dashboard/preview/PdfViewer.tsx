"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ActionButton } from "@/components/ui/action-button";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { useTranslation } from "@/lib/i18n/client";
import { extractPdfAnnotations, PdfJsLib } from "@/lib/pdf/extractAnnotations";
import { cn } from "@/lib/utils";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Maximize2, Minimize2, Save } from "lucide-react";
import { useTheme } from "next-themes";

import { useTRPC } from "@karakeep/shared-react/trpc";
import { zUploadResponseSchema } from "@karakeep/shared/types/uploads";
import { getAssetUrl } from "@karakeep/shared/utils/assetUtils";

// Served from apps/web/public/pdfjs (vendored pdf.js generic viewer).
const VIEWER_PATH = "/pdfjs/web/viewer.html";

// Dispatched by the PDF annotations list to jump to an annotation's page.
export const PDF_GOTO_PAGE_EVENT = "karakeep:pdf-goto-page";
export interface PdfGotoPageDetail {
  bookmarkId: string;
  pageIndex: number;
}

// The parts of the viewer's globals we use. They live in the iframe's window,
// which is same-origin so we can reach into it directly.
interface PdfViewerApp {
  initializedPromise: Promise<void>;
  eventBus: { on(name: string, cb: () => void): void };
  pdfDocument: {
    saveDocument(): Promise<Uint8Array>;
    annotationStorage: {
      onSetModified: (() => void) | null;
      onResetModified: (() => void) | null;
    };
  } | null;
  page: number;
  unbindWindowEvents(): void;
}

interface PdfViewerWindow extends Window {
  PDFViewerApplication: PdfViewerApp;
  PDFViewerApplicationOptions: {
    get(name: string): unknown;
    set(name: string, value: unknown): void;
  };
  pdfjsLib: PdfJsLib;
}

function viewerOptions(theme: string | undefined, lang: string) {
  return {
    // Ignore preferences persisted by the viewer in localStorage; Karakeep
    // owns the configuration.
    disablePreferences: true,
    enableComment: true,
    enableHighlightFloatingButton: true,
    enableSignatureEditor: true,
    // Don't fetch the alt-text ML model from a third-party server.
    enableAltTextModelDownload: false,
    enableGuessAltText: false,
    // 1 = light, 2 = dark.
    viewerCssTheme: theme === "dark" ? 2 : 1,
    localeProperties: { lang },
  };
}

export default function PdfViewer({
  bookmarkId,
  assetId,
  fileName,
  canSave,
  className,
}: {
  bookmarkId: string;
  assetId: string;
  fileName?: string | null;
  canSave: boolean;
  className?: string;
}) {
  const { t, i18n } = useTranslation();
  const { resolvedTheme } = useTheme();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [isDirty, setIsDirty] = useState(false);
  // Expands the viewer over the whole browser window (not the Fullscreen API).
  const [isMaximized, setIsMaximized] = useState(false);
  const [viewerSrc, setViewerSrc] = useState<{
    assetId: string;
    url: string;
  } | null>(null);

  // Read when the viewer boots, so keep them in refs: changing the theme or
  // language must not reload the document (and lose unsaved annotations).
  const optionsRef = useRef(viewerOptions(resolvedTheme, i18n.language));
  optionsRef.current = viewerOptions(resolvedTheme, i18n.language);

  const getViewerWindow = useCallback(
    () => (iframeRef.current?.contentWindow as PdfViewerWindow | null) ?? null,
    [],
  );

  // The viewer dispatches `webviewerloaded` on the parent document right
  // before it initializes: the only point where its options can be set.
  useEffect(() => {
    const onViewerLoaded = (e: Event) => {
      const win = (e as CustomEvent<{ source: Window }>).detail?.source as
        | PdfViewerWindow
        | undefined;
      if (!win || win !== getViewerWindow()) {
        return;
      }
      for (const [name, value] of Object.entries(optionsRef.current)) {
        win.PDFViewerApplicationOptions.set(name, value);
      }
      const app = win.PDFViewerApplication;
      void app.initializedPromise.then(() => {
        app.eventBus.on("documentloaded", () => {
          setIsDirty(false);
          const storage = app.pdfDocument?.annotationStorage;
          if (!storage) {
            return;
          }
          const onSet = storage.onSetModified;
          const onReset = storage.onResetModified;
          storage.onSetModified = () => {
            onSet?.();
            setIsDirty(true);
          };
          storage.onResetModified = () => {
            onReset?.();
            setIsDirty(false);
          };
        });
      });
    };
    document.addEventListener("webviewerloaded", onViewerLoaded);
    // Only point the iframe at the viewer once the listener is in place:
    // with server rendering, an iframe with a `src` already in the HTML can
    // boot the viewer before this effect runs, and the options are lost.
    setViewerSrc({
      assetId,
      url: `${VIEWER_PATH}?file=${encodeURIComponent(getAssetUrl(assetId))}`,
    });
    return () =>
      document.removeEventListener("webviewerloaded", onViewerLoaded);
  }, [assetId, getViewerWindow]);

  useEffect(() => {
    const onGotoPage = (e: Event) => {
      const detail = (e as CustomEvent<PdfGotoPageDetail>).detail;
      const app = getViewerWindow()?.PDFViewerApplication;
      if (detail?.bookmarkId === bookmarkId && app?.pdfDocument) {
        app.page = detail.pageIndex + 1;
      }
    };
    window.addEventListener(PDF_GOTO_PAGE_EVENT, onGotoPage);
    return () => window.removeEventListener(PDF_GOTO_PAGE_EVENT, onGotoPage);
  }, [bookmarkId, getViewerWindow]);

  // Escape restores the viewer instead of closing the preview dialog: listen
  // on window in the capture phase, before Radix's document listener.
  useEffect(() => {
    if (!isMaximized) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        setIsMaximized(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [isMaximized]);

  const { mutateAsync: saveAnnotations } = useMutation(
    api.pdfAnnotations.save.mutationOptions(),
  );

  const { mutate: save, isPending: isSaving } = useMutation({
    mutationFn: async () => {
      const win = getViewerWindow();
      const app = win?.PDFViewerApplication;
      if (!win || !app?.pdfDocument) {
        throw new Error("The PDF viewer is not ready");
      }
      const data = await app.pdfDocument.saveDocument();
      const opts = win.PDFViewerApplicationOptions;
      const annotations = await extractPdfAnnotations(win.pdfjsLib, data, {
        cMapUrl: opts.get("cMapUrl") as string,
        standardFontDataUrl: opts.get("standardFontDataUrl") as string,
        wasmUrl: opts.get("wasmUrl") as string,
      });

      const formData = new FormData();
      formData.append(
        "file",
        new File([data as BlobPart], fileName || "document.pdf", {
          type: "application/pdf",
        }),
      );
      const resp = await fetch("/api/assets", {
        method: "POST",
        body: formData,
      });
      if (!resp.ok) {
        throw new Error(await resp.text());
      }
      const upload = zUploadResponseSchema.parse(await resp.json());

      const result = await saveAnnotations({
        bookmarkId,
        assetId,
        newAssetId: upload.assetId,
        annotations,
      });
      // The document is reloaded from the new asset: drop the viewer's
      // "unsaved changes" prompt for the old one.
      app.unbindWindowEvents();
      return result;
    },
    onSuccess: (result) => {
      setIsDirty(false);
      queryClient.setQueryData(
        api.pdfAnnotations.getForBookmark.queryKey({ bookmarkId }),
        { annotations: result.annotations },
      );
      queryClient.invalidateQueries(
        api.bookmarks.getBookmark.queryFilter({ bookmarkId }),
      );
      queryClient.invalidateQueries(api.assets.list.pathFilter());
      toast({ description: t("preview.pdf.saved") });
    },
    onError: (e) => {
      toast({
        variant: "destructive",
        description: `${t("preview.pdf.save_failed")}: ${e.message}`,
      });
    },
  });

  return (
    <div
      // Toggling classes (not moving the node) keeps the iframe mounted, so
      // unsaved annotations survive maximizing and restoring.
      data-pdf-maximized={isMaximized ? "" : undefined}
      className={cn(
        "flex h-full w-full flex-col gap-2",
        className,
        isMaximized && "fixed inset-0 z-50 h-auto bg-background p-2",
      )}
    >
      <div className="flex items-center justify-end gap-3">
        {canSave && isDirty && (
          <span className="text-sm text-muted-foreground">
            {t("preview.pdf.unsaved_changes")}
          </span>
        )}
        {canSave && (
          <ActionButton
            size="sm"
            variant={isDirty ? "default" : "outline"}
            loading={isSaving}
            disabled={!isDirty}
            onClick={() => save()}
          >
            <Save className="mr-2 size-4" />
            {t("preview.pdf.save")}
          </ActionButton>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() => setIsMaximized((v) => !v)}
          title={t(
            isMaximized ? "preview.pdf.restore" : "preview.pdf.maximize",
          )}
        >
          {isMaximized ? (
            <Minimize2 className="mr-2 size-4" />
          ) : (
            <Maximize2 className="mr-2 size-4" />
          )}
          {t(isMaximized ? "preview.pdf.restore" : "preview.pdf.maximize")}
        </Button>
      </div>
      <iframe
        // A new asset means a new document: remount instead of navigating so
        // the old viewer instance is fully torn down.
        key={assetId}
        ref={iframeRef}
        title={fileName ?? "PDF"}
        src={viewerSrc?.assetId === assetId ? viewerSrc.url : undefined}
        className="min-h-0 w-full flex-1 rounded-md border"
      />
    </div>
  );
}
