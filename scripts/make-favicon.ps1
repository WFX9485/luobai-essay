# 生成站点 favicon：品牌绿圆角方块 + 白色「文」
param(
  [string]$FontFamily = 'Microsoft YaHei',
  [string]$OutDir = "$env:TEMP\lb-icon"
)

Add-Type -AssemblyName System.Drawing

$brand = [System.Drawing.Color]::FromArgb(255, 0, 125, 101)   # --primary: oklch(0.52 0.11 175)
$sizes = 16, 32, 48, 64, 128, 256

if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }

function New-IconBitmap([int]$size, [bool]$rounded) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAlias
  $g.Clear([System.Drawing.Color]::Transparent)

  # 背景
  $brush = New-Object System.Drawing.SolidBrush($brand)
  if ($rounded) {
    $r = [Math]::Max(2, $size * 0.19)
    $bg = New-Object System.Drawing.Drawing2D.GraphicsPath
    $bg.AddArc(0, 0, $r * 2, $r * 2, 180, 90)
    $bg.AddArc($size - $r * 2, 0, $r * 2, $r * 2, 270, 90)
    $bg.AddArc($size - $r * 2, $size - $r * 2, $r * 2, $r * 2, 0, 90)
    $bg.AddArc(0, $size - $r * 2, $r * 2, $r * 2, 90, 90)
    $bg.CloseFigure()
    $g.FillPath($brush, $bg)
    $bg.Dispose()
  } else {
    $g.FillRectangle($brush, 0, 0, $size, $size)
  }
  $brush.Dispose()

  # 「文」字：先取轮廓，再缩放到 62% 大小居中，避免不同字体的行高差异
  $fmt = New-Object System.Drawing.StringFormat
  $glyph = New-Object System.Drawing.Drawing2D.GraphicsPath
  $family = New-Object System.Drawing.FontFamily($FontFamily)
  $glyph.AddString('文', $family, [int][System.Drawing.FontStyle]::Bold, [single]$size, (New-Object System.Drawing.PointF(0, 0)), $fmt)
  $b = $glyph.GetBounds()
  $scale = ($size * 0.60) / $b.Height
  $m = New-Object System.Drawing.Drawing2D.Matrix
  $m.Scale($scale, $scale)
  $glyph.Transform($m)
  $b2 = $glyph.GetBounds()
  $m2 = New-Object System.Drawing.Drawing2D.Matrix
  $m2.Translate([single](($size - $b2.Width) / 2 - $b2.X), [single](($size - $b2.Height) / 2 - $b2.Y))
  $glyph.Transform($m2)

  $white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
  $g.FillPath($white, $glyph)
  $white.Dispose()

  $glyph.Dispose()
  $m.Dispose(); $m2.Dispose(); $family.Dispose(); $fmt.Dispose()
  $g.Dispose()
  return $bmp
}

# 1) 各尺寸 PNG
$pngs = @()
foreach ($s in $sizes) {
  $bmp = New-IconBitmap $s $true
  $path = Join-Path $OutDir "icon-$s.png"
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  $pngs += [pscustomobject]@{ Size = $s; Path = $path }
}

# 2) 打包成 ICO（每个尺寸一段 PNG 数据，现代浏览器和 Windows 都认）
$images = @()
foreach ($p in $pngs) { $images += , ([System.IO.File]::ReadAllBytes($p.Path)) }

$ms = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter($ms)
$bw.Write([UInt16]0)                 # reserved
$bw.Write([UInt16]1)                 # type: icon
$bw.Write([UInt16]$pngs.Count)       # count

$offset = 6 + 16 * $pngs.Count
for ($i = 0; $i -lt $pngs.Count; $i++) {
  $size = $pngs[$i].Size
  $data = $images[$i]
  $bw.Write([byte]($(if ($size -ge 256) { 0 } else { $size })))  # width
  $bw.Write([byte]($(if ($size -ge 256) { 0 } else { $size })))  # height
  $bw.Write([byte]0)                 # palette
  $bw.Write([byte]0)                 # reserved
  $bw.Write([UInt16]1)               # color planes
  $bw.Write([UInt16]32)              # bits per pixel
  $bw.Write([UInt32]$data.Length)
  $bw.Write([UInt32]$offset)
  $offset += $data.Length
}
foreach ($data in $images) { $bw.Write($data) }
$bw.Flush()
[System.IO.File]::WriteAllBytes((Join-Path $OutDir 'favicon.ico'), $ms.ToArray())
$bw.Dispose(); $ms.Dispose()

# 3) iOS 主屏图标（满幅、不透明）
$touch = New-IconBitmap 180 $false
$touch.Save((Join-Path $OutDir 'apple-touch-icon.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$touch.Dispose()

Get-ChildItem $OutDir | Select-Object Name, Length
