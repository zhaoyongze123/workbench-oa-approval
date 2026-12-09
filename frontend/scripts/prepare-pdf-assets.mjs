import { cpSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// PDF 的字体、字符映射与图像解码资源随应用同源发布，不把审批附件交给外部查看服务。
const source = new URL('../node_modules/pdfjs-dist/', import.meta.url);
const destination = new URL('../public/pdfjs/', import.meta.url);
mkdirSync(fileURLToPath(destination), { recursive: true });
for (const directory of ['cmaps', 'standard_fonts', 'wasm']) {
  cpSync(
    fileURLToPath(new URL(directory, source)),
    fileURLToPath(new URL(directory, destination)),
    { recursive: true },
  );
}
