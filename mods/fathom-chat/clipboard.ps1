# Prints the paths of the files on the clipboard, or of its picture saved as a new PNG in the
# temporary folder, for chat.js.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
if ([Windows.Forms.Clipboard]::ContainsFileDropList()) { [Windows.Forms.Clipboard]::GetFileDropList(); exit }
$picture = [Windows.Forms.Clipboard]::GetImage()
if (!$picture) { exit }
$file = Join-Path ([IO.Path]::GetTempPath()) "pasted-$(Get-Date -Format yyyyMMdd-HHmmss-fff).png"
$picture.Save($file, [Drawing.Imaging.ImageFormat]::Png)
$file
