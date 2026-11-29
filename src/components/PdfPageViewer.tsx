import React, { useEffect, useRef, useState } from 'react';
import { getDocumentProxy } from 'unpdf';
import { ChevronLeft, ChevronRight, Loader2, ZoomIn, ZoomOut } from 'lucide-react';

interface PdfPageViewerProps {
  pdfBuffer: ArrayBuffer;
  targetPage?: number | null;
  citationIndex?: number | null;
}

type PdfDocProxy = Awaited<ReturnType<typeof getDocumentProxy>>;

interface SinglePageCanvasProps {
  pdfDoc: PdfDocProxy;
  pageNumber: number;
  scale: number;
  isHighlighted: boolean;
  citationIndex?: number | null;
}

function PdfSinglePageCanvas({
  pdfDoc,
  pageNumber,
  scale,
  isHighlighted,
  citationIndex,
}: SinglePageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rendering, setRendering] = useState(true);
  const [aspectHeight, setAspectHeight] = useState<number>(Math.round(520 * scale));

  useEffect(() => {
    let cancelled = false;
    let renderTask: { cancel?: () => void; promise: Promise<void> } | null = null;

    const renderPage = async () => {
      setRendering(true);
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const renderViewport = page.getViewport({ scale: scale * dpr });

        setAspectHeight(Math.round(baseViewport.height));

        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = Math.floor(renderViewport.width);
        canvas.height = Math.floor(renderViewport.height);
        canvas.style.width = `${Math.floor(baseViewport.width)}px`;
        canvas.style.height = `${Math.floor(baseViewport.height)}px`;

        renderTask = page.render({
          canvas,
          canvasContext: ctx,
          viewport: renderViewport,
        }) as unknown as { cancel?: () => void; promise: Promise<void> };
        await renderTask.promise;
      } catch {
        // Cancelled or transient PDF.js render abort
      } finally {
        if (!cancelled) {
          setRendering(false);
        }
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel?.();
      } catch {
        // Ignore cancel errors
      }
    };
  }, [pdfDoc, pageNumber, scale]);

  return (
    <div className="relative flex flex-col items-center">
      <div
        className={`relative bg-white rounded-lg shadow-sm border overflow-hidden transition-shadow ${
          isHighlighted
            ? 'border-amber-400 ring-2 ring-amber-300/90 shadow-md'
            : 'border-slate-200'
        }`}
        style={{ minHeight: `${aspectHeight}px` }}
      >
        {isHighlighted && (
          <div className="absolute top-2 right-2 z-10 px-2 py-0.5 rounded-full bg-amber-300/95 text-slate-950 text-[11px] font-semibold shadow-sm tabular-nums">
            {citationIndex ? `Citation [${citationIndex}] · ` : ''}Page {pageNumber}
          </div>
        )}
        {rendering && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-50/70">
            <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
          </div>
        )}
        <canvas ref={canvasRef} className="block max-w-full h-auto" />
      </div>
      <span className="mt-1 text-[11px] text-slate-400 tabular-nums">Page {pageNumber}</span>
    </div>
  );
}

export function PdfPageViewer({
  pdfBuffer,
  targetPage = null,
  citationIndex = null,
}: PdfPageViewerProps) {
  const [pdfDoc, setPdfDoc] = useState<PdfDocProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scale, setScale] = useState(1.1);
  const [activePage, setActivePage] = useState(1);
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set([1, 2, 3]));
  const pageContainerRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const scrollRootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loadedDoc: PdfDocProxy | null = null;

    setLoadError(null);
    setPdfDoc(null);
    setNumPages(0);

    const load = async () => {
      try {
        const copy = new Uint8Array(pdfBuffer.slice(0));
        const doc = await getDocumentProxy(copy);
        if (cancelled) {
          void (doc as { destroy?: () => Promise<void> }).destroy?.();
          return;
        }
        loadedDoc = doc;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : 'Unable to render native PDF pages.'
          );
        }
      }
    };

    void load();

    return () => {
      cancelled = true;
      void (loadedDoc as { destroy?: () => Promise<void> } | null)?.destroy?.();
    };
  }, [pdfBuffer]);

  // Observe visible page slots so only nearby pages allocate <canvas> bitmaps
  useEffect(() => {
    if (!pdfDoc || numPages === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        setVisiblePages((prev) => {
          const next = new Set(prev);
          let lowestIntersecting = Infinity;
          for (const entry of entries) {
            const pageAttr = Number(entry.target.getAttribute('data-pdf-page'));
            if (!Number.isFinite(pageAttr) || pageAttr < 1) continue;
            if (entry.isIntersecting) {
              next.add(pageAttr);
              if (pageAttr < lowestIntersecting) lowestIntersecting = pageAttr;
            } else {
              next.delete(pageAttr);
            }
          }
          if (lowestIntersecting !== Infinity) {
            setActivePage(lowestIntersecting);
          }
          return next;
        });
      },
      {
        rootMargin: '450px 0px',
        threshold: 0.05,
      }
    );

    for (let p = 1; p <= numPages; p += 1) {
      const el = pageContainerRefs.current.get(p);
      if (el) observer.observe(el);
    }

    return () => observer.disconnect();
  }, [pdfDoc, numPages]);

  const jumpToPage = (pageNum: number) => {
    if (numPages === 0) return;
    const clamped = Math.max(1, Math.min(numPages, pageNum));
    setActivePage(clamped);
    setVisiblePages((prev) => {
      const next = new Set(prev);
      for (let p = Math.max(1, clamped - 2); p <= Math.min(numPages, clamped + 2); p += 1) {
        next.add(p);
      }
      return next;
    });
    window.requestAnimationFrame(() => {
      const el = pageContainerRefs.current.get(clamped);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  };

  useEffect(() => {
    if (pdfDoc && targetPage && targetPage >= 1 && targetPage <= numPages) {
      jumpToPage(targetPage);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfDoc, numPages, targetPage, citationIndex]);

  if (loadError) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">
        {loadError}
      </div>
    );
  }

  if (!pdfDoc) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin text-[#1A73E8]" />
        Loading native PDF pages...
      </div>
    );
  }

  const centerPage = targetPage && visiblePages.size === 0 ? targetPage : activePage;

  return (
    <div ref={scrollRootRef} className="space-y-3">
      {/* Toolbar */}
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 bg-white/95 backdrop-blur border border-slate-200 rounded-lg px-2.5 py-1.5 shadow-sm">
        <div className="flex items-center gap-1.5 text-xs text-slate-600 tabular-nums">
          <button
            type="button"
            onClick={() => jumpToPage(activePage - 1)}
            disabled={activePage <= 1}
            aria-label="Previous page"
            className="p-1 rounded hover:bg-slate-100 disabled:opacity-35"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <span>
            Page <strong>{activePage}</strong> / {numPages}
          </span>
          <button
            type="button"
            onClick={() => jumpToPage(activePage + 1)}
            disabled={activePage >= numPages}
            aria-label="Next page"
            className="p-1 rounded hover:bg-slate-100 disabled:opacity-35"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1 text-xs text-slate-600 tabular-nums">
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.7, Number((s - 0.15).toFixed(2))))}
            aria-label="Zoom out"
            className="p-1 rounded hover:bg-slate-100"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="w-11 text-center font-medium">{Math.round(scale * 100)}%</span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(2.0, Number((s + 0.15).toFixed(2))))}
            aria-label="Zoom in"
            className="p-1 rounded hover:bg-slate-100"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Pages */}
      <div className="space-y-4">
        {Array.from({ length: numPages }, (_, idx) => {
          const pageNum = idx + 1;
          const shouldRender =
            visiblePages.has(pageNum) ||
            Math.abs(pageNum - centerPage) <= 2 ||
            (targetPage !== null && Math.abs(pageNum - targetPage) <= 1);
          const isHighlighted = targetPage === pageNum;

          return (
            <div
              key={pageNum}
              data-pdf-page={pageNum}
              ref={(el) => {
                if (el) pageContainerRefs.current.set(pageNum, el);
                else pageContainerRefs.current.delete(pageNum);
              }}
              className="scroll-mt-12"
            >
              {shouldRender ? (
                <PdfSinglePageCanvas
                  pdfDoc={pdfDoc}
                  pageNumber={pageNum}
                  scale={scale}
                  isHighlighted={isHighlighted}
                  citationIndex={citationIndex}
                />
              ) : (
                <div className="h-[520px] rounded-lg border border-dashed border-slate-200 bg-slate-50/70 flex items-center justify-center text-xs text-slate-400 tabular-nums">
                  Page {pageNum}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
