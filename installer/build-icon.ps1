# Convert the transparent portrait to Windows icon frames and the web UI asset.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$assets = Join-Path $PSScriptRoot 'assets'
$publicDir = Join-Path $PSScriptRoot '..\frontend\public'
New-Item -ItemType Directory -Force -Path $assets, $publicDir | Out-Null
$cat = [Drawing.Bitmap]::FromFile((Join-Path $PSScriptRoot 'cat.png'))
$sizes = 16,20,24,32,40,48,64,96,128,256
$frames = @{}
try {
    foreach ($size in ($sizes + 512)) {
        $bitmap = [Drawing.Bitmap]::new($size, $size)
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        $stream = [IO.MemoryStream]::new()
        try {
            $graphics.InterpolationMode = 'HighQualityBicubic'
            $graphics.PixelOffsetMode = 'HighQuality'
            $graphics.DrawImage($cat, 0, 0, $size, $size)
            $bitmap.Save($stream, [Drawing.Imaging.ImageFormat]::Png)
            $frames[$size] = $stream.ToArray()
        } finally {
            $stream.Dispose()
            $graphics.Dispose()
            $bitmap.Dispose()
        }
    }
} finally { $cat.Dispose() }
[IO.File]::WriteAllBytes((Join-Path $assets 'app.png'), $frames[512])
[IO.File]::WriteAllBytes((Join-Path $publicDir 'guagua.png'), $frames[256])
# ICONDIR and ICONDIRENTRY, followed by PNG frames with the original alpha.
$writer = [IO.BinaryWriter]::new([IO.File]::Create((Join-Path $assets 'app.ico')))
try {
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    foreach ($size in $sizes) {
        $writer.Write([byte]($size % 256))
        $writer.Write([byte]($size % 256))
        $writer.Write([uint16]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]32)
        $writer.Write([uint32]$frames[$size].Length)
        $writer.Write([uint32]$offset)
        $offset += $frames[$size].Length
    }
    foreach ($size in $sizes) { $writer.Write($frames[$size]) }
} finally { $writer.Dispose() }
