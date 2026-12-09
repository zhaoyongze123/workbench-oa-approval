import { useEffect, useEffectEvent, useRef } from 'react';
import type { DocumentPreviewProps, PreviewLayout } from '../preview-contract';
import './preview-renderers.css';

const WORD_FRAME_DOCUMENT = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; img-src data: blob:; font-src data: blob:; style-src 'unsafe-inline' data: blob:;">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    html, body { margin: 0; padding: 0; width: max-content; min-width: 100%; overflow: hidden; }
    body { color: CanvasText; background: transparent; }
    #docx-sizer { position: relative; overflow: hidden; }
    #docx-render-root { position: absolute; inset: 0 auto auto 0; transform-origin: top left; }
    #docx-render-root a { pointer-events: none; color: inherit; text-decoration: none; }
    #docx-render-root section.docx { background: white; }
  </style>
</head>
<body>
  <div id="docx-document-styles"></div>
  <div id="docx-sizer"><div id="docx-render-root"></div></div>
</body>
</html>`;

/**
 * 将 Word 放在无脚本 sandbox iframe 中渲染，隔开第三方 HTML、字体和页面样式。
 * Word 分段仅依据 docx-preview 实际产出的 section，不推测或补造 Office 分页。
 */
export function WordPreview({
  buffer,
  scale,
  page,
  onReady,
  onError,
}: DocumentPreviewProps) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const metricsRef = useRef<PreviewLayout | null>(null);
  const renderGenerationRef = useRef(0);

  const applyScale = useEffectEvent(() => {
    const frame = frameRef.current;
    const metrics = metricsRef.current;
    const doc = frame?.contentDocument;
    const sizer = doc?.getElementById('docx-sizer');
    const root = doc?.getElementById('docx-render-root');
    if (!frame || !sizer || !root || !metrics) return;

    const safeScale = Math.max(0.05, Math.min(4, scale));
    root.style.width = `${metrics.width}px`;
    root.style.height = `${metrics.height}px`;
    root.style.transform = `scale(${safeScale})`;
    sizer.style.width = `${metrics.width * safeScale}px`;
    sizer.style.height = `${metrics.height * safeScale}px`;
    frame.style.width = `${metrics.width * safeScale}px`;
    frame.style.height = `${metrics.height * safeScale}px`;
  });

  const scrollToSegment = useEffectEvent(() => {
    const frame = frameRef.current;
    const metrics = metricsRef.current;
    if (!frame || !metrics || metrics.mode !== 'segments') return;

    const sections = frame.contentDocument?.querySelectorAll<HTMLElement>(
      '#docx-render-root section.docx',
    );
    const target = sections?.item(Math.max(0, Math.min(page - 1, metrics.count - 1)));
    const viewport = frame.closest<HTMLElement>('[data-preview-viewport]');
    if (!target || !viewport) return;

    const targetTop = target.getBoundingClientRect().top;
    const frameTop = frame.getBoundingClientRect().top;
    const viewportTop = viewport.getBoundingClientRect().top;
    viewport.scrollTo({
      top: viewport.scrollTop + frameTop - viewportTop + targetTop,
      behavior: 'auto',
    });
  });

  const renderDocument = useEffectEvent(async () => {
    const frame = frameRef.current;
    const doc = frame?.contentDocument;
    const host = doc?.getElementById('docx-render-root');
    const styles = doc?.getElementById('docx-document-styles');
    if (!frame || !doc || !host || !styles) return;

    const generation = ++renderGenerationRef.current;
    metricsRef.current = null;
    host.replaceChildren();
    try {
      const { renderAsync } = await import('docx-preview');
      if (generation !== renderGenerationRef.current) return;

      // 引擎会清空样式容器；独立槽保留 head 中的 CSP 与阅读器尺寸/滚动约束。
      await renderAsync(new Blob([new Uint8Array(buffer)]), host, styles, {
        inWrapper: false,
        ignoreWidth: false,
        ignoreHeight: true,
        breakPages: true,
        ignoreLastRenderedPageBreak: false,
        renderHeaders: true,
        renderFooters: true,
        renderFootnotes: true,
        renderEndnotes: true,
        renderAltChunks: false,
        useBase64URL: true,
        className: 'docx',
      });
      if (generation !== renderGenerationRef.current) return;

      // docx-preview 会异步解码嵌入图片与字体；测量前等布局资源就绪，避免画布高度偏小。
      const images = Array.from(host.querySelectorAll<HTMLImageElement>('img'));
      await Promise.all(images.map((image) => image.decode()));
      await doc.fonts.ready;
      if (generation !== renderGenerationRef.current) return;

      const sections = Array.from(host.querySelectorAll<HTMLElement>('section.docx'));
      if (sections.length === 0) {
        throw new Error('文档没有可显示的正文内容');
      }

      // 以原始 section 几何尺寸作为 100% 基准；缩放只影响画布占位，不遮住后续内容。
      const width = Math.ceil(
        Math.max(...sections.map((section) => section.offsetWidth)),
      );
      const height = Math.ceil(host.scrollHeight);
      if (!Number.isFinite(width) || width <= 0 || height <= 0) {
        throw new Error('无法读取 Word 文档版面尺寸');
      }

      const info: PreviewLayout = {
        width,
        height,
        count: sections.length,
        mode: sections.length > 1 ? 'segments' : 'continuous',
      };
      // 超链接可能指向文档外部；预览只呈现内容，不允许在 iframe 中跳转。
      host.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((link) => {
        link.removeAttribute('href');
        link.removeAttribute('target');
        link.tabIndex = -1;
      });
      metricsRef.current = info;
      applyScale();
      onReady(info);
      scrollToSegment();
    } catch (error) {
      if (generation !== renderGenerationRef.current) return;
      onError(error instanceof Error ? error.message : 'Word 文档渲染失败');
    }
  });

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let started = false;
    const startOnce = () => {
      // about:blank 也可能 readyState=complete，需等 srcDoc 容器实际存在。
      if (!frame.contentDocument?.getElementById('docx-render-root')) return;
      if (started) return;
      started = true;
      void renderDocument();
    };
    frame.addEventListener('load', startOnce);
    if (frame.contentDocument?.readyState === 'complete') startOnce();
    return () => {
      renderGenerationRef.current += 1;
      frame.removeEventListener('load', startOnce);
    };
  }, [buffer]);

  useEffect(() => {
    applyScale();
  }, [scale]);

  useEffect(() => {
    scrollToSegment();
  }, [page]);

  return (
    <iframe
      ref={frameRef}
      title="Word 文档版式预览"
      data-testid="word-preview-frame"
      className="word-preview-frame"
      sandbox="allow-same-origin"
      srcDoc={WORD_FRAME_DOCUMENT}
    />
  );
}
