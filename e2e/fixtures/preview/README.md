# 文件预览公开样本

此目录包含可提交的小型真实格式样本，用于 `e2e/file-preview.spec.ts`。样本不来自生产附件，也不含个人或客户资料。生成后保留 DOCX、PDF、XLSX/XLS 和图片二进制，以便 CI 和人工复核无需预装 Office。

## 生成配方

在仓库根目录执行：

```sh
python3 e2e/fixtures/preview/generate_docx.py
python3 e2e/fixtures/preview/generate_images.py
python3 e2e/fixtures/preview/generate_text_fixtures.py
node e2e/fixtures/preview/generate-sheets.mjs
soffice --headless --convert-to pdf --outdir e2e/fixtures/preview e2e/fixtures/preview/preview-layout.docx
```

`generate_docx.py` 使用 `python-docx` 创建真实 OOXML，含原生标题层级、表格、Pillow 生成并嵌入的图片、页眉页脚及两处显式分页；生成器和目标 DOCX 均不携带私人源文档。需要确认 PDF 页数时运行 `pdfinfo preview-layout.pdf`；生成时应为三页。

`generate_images.py` 使用 Pillow 分别编码 PNG、JPEG（`.jpg`/`.jpeg`）、WebP 与双帧 GIF，扩展名不是伪装的文本或 ZIP。`generate-sheets.mjs` 使用前端安装的 SheetJS 生成 XLSX 和 BIFF8 XLS，均含概览、多 sheet、完全空白 sheet、201 行 × 51 列数据和末页标记。其他文本样本由 `generate_text_fixtures.py` 生成，包含 UTF-8 BOM 与可见 Unicode 内容。

LibreOffice 和 Python/Pillow 是样本维护者的生成依赖；E2E 运行只读取已提交的二进制样本，不要求构建机具备 LibreOffice。若调整 recipe，应同时更新生成物与测试断言。
