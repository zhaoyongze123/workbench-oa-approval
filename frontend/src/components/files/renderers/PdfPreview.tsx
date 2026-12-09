/// <reference types="vite/client" />

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';
import type { DocumentPreviewProps, PreviewLayout } from '../preview-contract';
import './preview-renderers.css';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
const PDF_ASSET_BASE = `${import.meta.env.BASE_URL}pdfjs/`;

/** 单页 canvas 渲染，PDF.js 的 worker 与主 bundle 一起由 Vite 打包。 */
export function PdfPreview({
  buffer,
  scale,
  page,
  onReady,
  onError,
}: DocumentPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfState, setPdfState] = useState<{
    buffer: ArrayBuffer;
    document: pdfjsLib.PDFDocumentProxy;
  } | null>(null);

  const reportReady = useEffectEvent(onReady);
  const reportError = useEffectEvent(onError);

  useEffect(() => {
    let disposed = false;
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas.style.width = '0px';
      canvas.style.height = '0px';
    }
    const task = pdfjsLib.getDocument({
      data: new Uint8Array(buffer.slice(0)),
      standardFontDataUrl: `${PDF_ASSET_BASE}standard_fonts/`,
      cMapUrl: `${PDF_ASSET_BASE}cmaps/`,
      cMapPacked: true,
      wasmUrl: `${PDF_ASSET_BASE}wasm/`,
    });

    void task.promise
      .then(async (document) => {
        if (disposed) {
          await task.destroy();
          return;
        }
        const firstPage = await document.getPage(1);
        if (disposed) {
          await task.destroy();
          return;
        }
        const viewport = firstPage.getViewport({ scale: 1 });
        const info: PreviewLayout = {
          width: viewport.width,
          height: viewport.height,
          count: document.numPages,
          mode: 'pages',
        };
        setPdfState({ buffer, document });
        reportReady(info);
      })
      .catch((error: unknown) => {
        if (disposed) return;
        reportError(error instanceof Error ? error.message : 'PDF 文档加载失败');
      });

    return () => {
      disposed = true;
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      void task.destroy().catch(() => undefined);
    };
  }, [buffer]);

  useEffect(() => {
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    const canvas = canvasRef.current;
    if (!canvas || !pdfState || pdfState.buffer !== buffer) return;

    const renderPage = async () => {
      try {
        delete canvas.dataset.renderedPage;
        const pageNumber = Math.max(1, Math.min(page, pdfState.document.numPages));
        const pdfPage = await pdfState.document.getPage(pageNumber);
        if (cancelled) return;
        // PDF 可混合不同纸张方向，适宽基准必须跟随当前页，不能一直沿用第一页尺寸。
        const natural = pdfPage.getViewport({ scale: 1 });
        reportReady({
          width: natural.width,
          height: natural.height,
          count: pdfState.document.numPages,
          mode: 'pages',
        });
        const safeScale = Math.max(0.05, Math.min(4, scale));
        const viewport = pdfPage.getViewport({ scale: safeScale });
        const pixelRatio = window.devicePixelRatio || 1;
        canvas.width = Math.ceil(viewport.width * pixelRatio);
        canvas.height = Math.ceil(viewport.height * pixelRatio);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;

        renderTask = pdfPage.render({
          canvas,
          viewport,
          transform: pixelRatio === 1 ? undefined : [pixelRatio, 0, 0, pixelRatio, 0, 0],
        });
        await renderTask.promise;
        if (!cancelled) canvas.dataset.renderedPage = String(pageNumber);
      } catch (error) {
        if (cancelled) return;
        if (error instanceof Error && error.name === 'RenderingCancelledException') {
          return;
        }
        reportError(error instanceof Error ? error.message : 'PDF 页面渲染失败');
      }
    };
    void renderPage();

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [buffer, page, pdfState, scale]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="pdf-preview-canvas"
      className="pdf-preview-canvas"
      aria-label={`PDF 第 ${page} 页`}
    />
  );
}
