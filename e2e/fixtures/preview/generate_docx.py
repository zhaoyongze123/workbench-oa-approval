#!/usr/bin/env python3
"""Generate the public DOCX regression sample used by file-preview E2E."""
from pathlib import Path
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Inches, Pt, RGBColor
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent
ART = ROOT / '.generated'
ART.mkdir(exist_ok=True)

# A non-private, deterministic diagram gives the DOCX a real embedded raster image.
image = Image.new('RGB', (720, 260), '#eaf2ff')
draw = ImageDraw.Draw(image)
draw.rounded_rectangle((30, 30, 690, 230), radius=22, fill='#ffffff', outline='#4f6fbd', width=4)
draw.text((70, 85), 'Public fixture: file preview', fill='#23395d')
draw.text((70, 140), 'Upload -> authorized read -> local render', fill='#23395d')
image_path = ART / 'preview-flow.png'
image.save(image_path, format='PNG')

doc = Document()
section = doc.sections[0]
section.top_margin = Inches(0.68)
section.bottom_margin = Inches(0.68)
section.left_margin = Inches(0.78)
section.right_margin = Inches(0.78)
normal = doc.styles['Normal']
normal.font.name = 'Aptos'
normal.font.size = Pt(10.5)
normal.font.color.rgb = RGBColor(36, 45, 60)
normal.paragraph_format.space_after = Pt(2)
normal.paragraph_format.line_spacing = 1.0

header = section.header.paragraphs[0]
header.text = '公开回归样本 · 文件预览工作区'
header.alignment = WD_ALIGN_PARAGRAPH.RIGHT
header.runs[0].font.size = Pt(8)
footer = section.footer.paragraphs[0]
footer.text = '生成方式见同目录 README.md · 不含私有业务数据'
footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
footer.runs[0].font.size = Pt(8)

p = doc.add_paragraph('DOCX 版式阅读验收样本', style='Title')
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
doc.add_paragraph('这是公开、可重复生成的真实 OOXML 文档，用于核验结构样式、图片、表格与显式分页。')
doc.add_heading('一、标题层级与正文样式', level=1)
doc.add_paragraph('一级标题使用 Word 原生 Heading 1 样式。此段含中文、English、数字 12345，以及可见的粗体和斜体。')
doc.add_heading('1.1 次级标题', level=2)
doc.add_paragraph('二级标题使用 Heading 2；列表保留段落层级。')
for text in ['审批人先查看附件基本信息。', '正文区域保持文档阅读顺序。', '复杂排版以下载的原始文件为准。']:
    doc.add_paragraph(text, style='List Bullet')
doc.add_heading('二、真实内嵌图片', level=1)
doc.add_paragraph('下方图片为本脚本生成的 PNG，并嵌入 DOCX 的 media 关系中。')
doc.add_picture(str(image_path), width=Inches(4.8))
doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER

doc.add_heading('三、表格与单元格换行', level=1)
table = doc.add_table(rows=1, cols=3)
table.style = 'Table Grid'
for cell, value in zip(table.rows[0].cells, ['项目', '状态', '说明']):
    cell.text = value
for values in [
    ('结构', '已准备', '真实 OOXML 样本。'),
    ('布局', '待验收', '受窗口和缩放影响。'),
    ('安全', '只读预览', '样式隔离在 sandbox。'),
]:
    row = table.add_row()
    for cell, value in zip(row.cells, values):
        cell.text = value

doc.add_page_break()
doc.add_heading('四、显式分页标记之后的内容', level=1)
doc.add_paragraph('本节由真实 w:br page break 分隔。预览器应显示第二个文档分段，而不能把连续阅读分段伪称为 Office 页数。')
for i in range(1, 13):
    doc.add_paragraph(f'第二分段正文行 {i:02d}：保持内容可滚动，页脚应留在文档页底。')

doc.add_page_break()
doc.add_heading('五、第三分段与文档末尾', level=1)
doc.add_paragraph('末尾标记：PREVIEW_FIXTURE_END_第三页。用于确认显式分页后的最终内容可读且顺序正确。')
doc.add_paragraph('文档边界说明：字体可能被替代，浏览器不会更新字段，也不承诺与 Office 自动分页完全一致。')
doc.save(ROOT / 'preview-layout.docx')
image_path.unlink()
ART.rmdir()
print(ROOT / 'preview-layout.docx')
