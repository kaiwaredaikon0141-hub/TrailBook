# Export all PWA icons from favicon.svg. No network or third-party tooling.
# Run on Windows: powershell -NoProfile -STA -ExecutionPolicy Bypass -File scripts/build-maskable-icons.ps1
# The existing script name is retained; both normal and maskable assets are built.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName WindowsBase, PresentationCore
$iconDirectory = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../src/icons'))
[xml]$source = Get-Content -LiteralPath (Join-Path $PSScriptRoot '../src/favicon.svg') -Raw -Encoding UTF8
$svg = $source.DocumentElement
$rect = $svg.SelectSingleNode("*[local-name()='rect']")
$mark = $svg.SelectSingleNode("*[local-name()='g']")
$circle = $mark.SelectSingleNode("*[local-name()='circle']")
$path = $mark.SelectSingleNode("*[local-name()='path']")
$viewBox = $svg.GetAttribute('viewBox').Split(' ')
if ($viewBox.Count -ne 4 -or $viewBox[0] -ne '0' -or $viewBox[1] -ne '0' -or
    $viewBox[2] -ne $viewBox[3]) { throw 'Expected a square icon viewBox.' }
$extent = [double]$viewBox[2]
if ($mark.GetAttribute('transform') -notmatch '^translate\(([\d.]+) ([\d.]+)\)$') {
    throw 'Expected one translated compass group.'
}
$offsetX = [double]$Matches[1]
$offsetY = [double]$Matches[2]
$background = [Windows.Media.SolidColorBrush]::new(
    [Windows.Media.ColorConverter]::ConvertFromString($rect.GetAttribute('fill')))
$ink = [Windows.Media.SolidColorBrush]::new(
    [Windows.Media.ColorConverter]::ConvertFromString($mark.GetAttribute('stroke')))
$pen = [Windows.Media.Pen]::new($ink, [double]$mark.GetAttribute('stroke-width'))
$pen.StartLineCap = $pen.EndLineCap = [Windows.Media.PenLineCap]::Round
$pen.LineJoin = [Windows.Media.PenLineJoin]::Round
$needle = [Windows.Media.Geometry]::Parse($path.GetAttribute('d'))

foreach ($purpose in 'any', 'maskable') {
    foreach ($size in 192, 512) {
        $visual = [Windows.Media.DrawingVisual]::new()
        $drawing = $visual.RenderOpen()
        $drawing.PushTransform([Windows.Media.ScaleTransform]::new($size / $extent, $size / $extent))
        $radius = if ($purpose -eq 'maskable') { 0 } else { [double]$rect.GetAttribute('rx') }
        $drawing.DrawRoundedRectangle($background, $null,
            [Windows.Rect]::new(0, 0, $extent, $extent), $radius, $radius)
        $drawing.PushTransform([Windows.Media.TranslateTransform]::new($offsetX, $offsetY))
        $drawing.DrawEllipse($null, $pen,
            [Windows.Point]::new([double]$circle.GetAttribute('cx'), [double]$circle.GetAttribute('cy')),
            [double]$circle.GetAttribute('r'), [double]$circle.GetAttribute('r'))
        $drawing.DrawGeometry($null, $pen, $needle)
        $drawing.Pop()
        $drawing.Pop()
        $drawing.Close()
        $bitmap = [Windows.Media.Imaging.RenderTargetBitmap]::new(
            $size, $size, 96, 96, [Windows.Media.PixelFormats]::Pbgra32)
        $bitmap.Render($visual)
        $encoder = [Windows.Media.Imaging.PngBitmapEncoder]::new()
        $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
        $name = if ($purpose -eq 'maskable') { "trailbook-maskable-$size.png" } else { "trailbook-$size.png" }
        $stream = [IO.File]::Open((Join-Path $iconDirectory $name), [IO.FileMode]::Create)
        try { $encoder.Save($stream) } finally { $stream.Dispose() }
        Write-Output "Built $name ($size x $size)"
    }
}
