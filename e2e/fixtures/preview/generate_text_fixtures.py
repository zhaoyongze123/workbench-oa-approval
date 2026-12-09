#!/usr/bin/env python3
"""Generate small UTF-8 BOM text samples for the preview reader."""
from pathlib import Path

root = Path(__file__).resolve().parent
samples = {
    'preview-data.csv': '项目,金额,备注\r\n演示,1200,"中文，含逗号"\r\n第二行,0,"换行\n仍在字段内"\r\n',
    'preview-data.txt': '纯文本样本\nUnicode: 中文 / 日本語 / emoji 🧭\n尾部标记 PREVIEW_TEXT_END',
    'preview-data.md': '# Markdown 作为文本\n\n<script>must remain text</script>\n\nPREVIEW_MD_END',
    'preview-data.json': '{\n  "标题": "JSON 文本样本",\n  "安全": "<img src=x onerror=alert(1)>",\n  "尾部": "PREVIEW_JSON_END"\n}',
    'preview-data.log': '2026-12-08T10:00:00Z INFO 预览日志开始\n2026-12-08T10:00:01Z WARN Unicode 🧭\nPREVIEW_LOG_END',
}
for filename, content in samples.items():
    (root / filename).write_bytes(b'\xef\xbb\xbf' + content.encode('utf-8'))
