Add-Type -AssemblyName System.Drawing
$path = 'logo.png'
$img = [System.Drawing.Image]::FromFile($path)
Write-Host "Dimensions: $($img.Width) x $($img.Height)"
$bmp = New-Object System.Drawing.Bitmap $img
$width = $bmp.Width
$height = $bmp.Height
$top = 0
while ($top -lt $height) {
    $rowAllTransparent = $true
    for ($x = 0; $x -lt $width; $x++) {
        if ($bmp.GetPixel($x, $top).A -ne 0) { $rowAllTransparent = $false; break }
    }
    if (-not $rowAllTransparent) { break }
    $top++
}
$bottom = $height - 1
while ($bottom -ge 0) {
    $rowAllTransparent = $true
    for ($x = 0; $x -lt $width; $x++) {
        if ($bmp.GetPixel($x, $bottom).A -ne 0) { $rowAllTransparent = $false; break }
    }
    if (-not $rowAllTransparent) { break }
    $bottom--
}
$left = 0
while ($left -lt $width) {
    $colAllTransparent = $true
    for ($y = 0; $y -lt $height; $y++) {
        if ($bmp.GetPixel($left, $y).A -ne 0) { $colAllTransparent = $false; break }
    }
    if (-not $colAllTransparent) { break }
    $left++
}
$right = $width - 1
while ($right -ge 0) {
    $colAllTransparent = $true
    for ($y = 0; $y -lt $height; $y++) {
        if ($bmp.GetPixel($right, $y).A -ne 0) { $colAllTransparent = $false; break }
    }
    if (-not $colAllTransparent) { break }
    $right--
}
Write-Host "Crop: $left,$top - $right,$bottom"
$cropWidth = $right - $left + 1
$cropHeight = $bottom - $top + 1
Write-Host "Crop size: $cropWidth x $cropHeight"
if ($cropWidth -lt $width -or $cropHeight -lt $height) {
    $rect = New-Object System.Drawing.Rectangle($left, $top, $cropWidth, $cropHeight)
    $cropped = $bmp.Clone($rect, $bmp.PixelFormat)
    $cropped.Save('logo-cropped.png', [System.Drawing.Imaging.ImageFormat]::Png)
    Write-Host 'Saved cropped logo to logo-cropped.png'
} else {
    Write-Host 'No transparent border found; no cropping needed.'
}
$bmp.Dispose(); $img.Dispose();
