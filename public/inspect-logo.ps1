Add-Type -AssemblyName System.Drawing
$path = 'logo.png'
$img = [System.Drawing.Bitmap]::FromFile($path)
$width = $img.Width
$height = $img.Height
Write-Host "Dimensions: $width x $height"
$bmp = $img
function RowUniform($y) {
    $first = $bmp.GetPixel(0, $y)
    for ($x = 1; $x -lt $width; $x++) {
        $p = $bmp.GetPixel($x, $y)
        if ($p.A -ne $first.A -or $p.R -ne $first.R -or $p.G -ne $first.G -or $p.B -ne $first.B) { return $false }
    }
    return $true
}
function ColUniform($x) {
    $first = $bmp.GetPixel($x, 0)
    for ($y = 1; $y -lt $height; $y++) {
        $p = $bmp.GetPixel($x, $y)
        if ($p.A -ne $first.A -or $p.R -ne $first.R -or $p.G -ne $first.G -or $p.B -ne $first.B) { return $false }
    }
    return $true
}
$top = 0
while ($top -lt $height -and RowUniform($top)) { $top++ }
$bottom = $height - 1
while ($bottom -ge 0 -and RowUniform($bottom)) { $bottom-- }
$left = 0
while ($left -lt $width -and ColUniform($left)) { $left++ }
$right = $width - 1
while ($right -ge 0 -and ColUniform($right)) { $right-- }
Write-Host "Crop: $left,$top - $right,$bottom"
Write-Host "Crop size: $($right-$left+1) x $($bottom-$top+1)"
if ($left -gt 0 -or $top -gt 0 -or $right -lt $width - 1 -or $bottom -lt $height - 1) {
    $rect = New-Object System.Drawing.Rectangle($left, $top, $right - $left + 1, $bottom - $top + 1)
    $cropped = $bmp.Clone($rect, $bmp.PixelFormat)
    $cropped.Save('logo-cropped.png', [System.Drawing.Imaging.ImageFormat]::Png)
    Write-Host 'Saved cropped logo to logo-cropped.png'
} else {
    Write-Host 'No uniform border found; no cropping needed.'
}
$bmp.Dispose()
$img.Dispose()
