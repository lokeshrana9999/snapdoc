# Builds triage/neon_prompt.md: brief head + assignment + each sample doc with its image list.
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $PSScriptRoot 'neon_prompt.md'
$sb = New-Object System.Text.StringBuilder
[void]$sb.Append((Get-Content (Join-Path $PSScriptRoot 'neon_brief_head.md') -Raw -Encoding UTF8))
[void]$sb.AppendLine("## Assignment (transcribed from the PDF)`n")
[void]$sb.AppendLine((Get-Content (Join-Path $root 'assignment\ASSIGNMENT.md') -Raw -Encoding UTF8))
Get-ChildItem (Join-Path $root 'assignment\samples') -Directory | ForEach-Object {
  [void]$sb.AppendLine("`n---`n`n## Sample: $($_.Name)`n")
  [void]$sb.AppendLine("Images:")
  Get-ChildItem (Join-Path $_.FullName 'images') -File | ForEach-Object {
    $dim = ''
    try { Add-Type -AssemblyName System.Drawing; $img = [System.Drawing.Image]::FromFile($_.FullName); $dim = " $($img.Width)x$($img.Height)px"; $img.Dispose() } catch {}
    [void]$sb.AppendLine("- $($_.Name) ($([math]::Round($_.Length/1KB)) KB$dim)")
  }
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('~~~~markdown')
  [void]$sb.AppendLine((Get-Content (Join-Path $_.FullName 'document.md') -Raw -Encoding UTF8))
  [void]$sb.AppendLine('~~~~')
}
[IO.File]::WriteAllText($out, $sb.ToString(), (New-Object Text.UTF8Encoding($false)))
Write-Output "wrote $out ($((Get-Item $out).Length) bytes)"
