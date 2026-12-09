#!/usr/bin/env python3
"""Generate actual PNG/JPEG/WebP/GIF preview fixtures with Pillow."""
from pathlib import Path
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parent
base = Image.new('RGB', (960, 540), '#f3f7fb')
draw = ImageDraw.Draw(base)
draw.rounded_rectangle((38, 38, 922, 502), radius=24, fill='white', outline='#315b8a', width=5)
draw.text((84, 120), '真实图像格式样本', fill='#1c3557')
draw.text((84, 184), 'Unicode: 中文 / 日本語 / emoji 🧭', fill='#1c3557')
draw.text((84, 248), 'Size: 960 × 540 px', fill='#1c3557')
base.save(root / 'preview-image.png', format='PNG')
base.save(root / 'preview-image.jpg', format='JPEG', quality=88)
base.save(root / 'preview-image.jpeg', format='JPEG', quality=88)
base.save(root / 'preview-image.webp', format='WEBP', quality=86)
frame1 = base.copy()
frame2 = base.copy()
ImageDraw.Draw(frame1).ellipse((735, 310, 805, 380), fill='#a14242')
ImageDraw.Draw(frame2).ellipse((785, 310, 855, 380), fill='#4165a0')
frame1.save(root / 'preview-image.gif', format='GIF', save_all=True, append_images=[frame2], duration=[350, 350], loop=0)
