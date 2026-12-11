# Builds plans/ai-inline/neon_prompt.md: brief head + the repo files Neon needs, inlined (Neon reads nothing itself).
$here = $PSScriptRoot
$root = Split-Path -Parent (Split-Path -Parent $here)
$out = Join-Path $here 'neon_prompt.md'
$sb = New-Object System.Text.StringBuilder
[void]$sb.Append((Get-Content (Join-Path $here 'neon_brief_head.md') -Raw -Encoding UTF8))

function Add-File([string] $rel, [string] $lang, [int] $maxLines = 0) {
  $full = Join-Path $root $rel
  $lines = Get-Content $full -Encoding UTF8
  $note = ''
  if ($maxLines -gt 0 -and $lines.Count -gt $maxLines) { $lines = $lines[0..($maxLines - 1)]; $note = " (first $maxLines lines)" }
  [void]$sb.AppendLine("`n## File: $rel$note`n")
  [void]$sb.AppendLine("~~~~$lang")
  [void]$sb.AppendLine(($lines -join "`n"))
  [void]$sb.AppendLine('~~~~')
}

Add-File 'assignment/ASSIGNMENT.md' 'markdown'
Add-File 'plans/ambitious-plan.md' 'markdown'
Add-File 'plans/phases.md' 'markdown'
Add-File 'docs/DECISIONS.md' 'markdown'
Add-File 'spikes/ocr/RESULT.md' 'markdown' 60
Add-File 'packages/contracts/src/index.ts' 'ts'
Add-File 'packages/annotate/src/define.ts' 'ts'
Add-File 'packages/annotate/src/layer.ts' 'ts'
Add-File 'packages/annotate/src/registry.ts' 'ts'
Add-File 'packages/annotate/src/tools/index.ts' 'ts'
Add-File 'packages/annotate/src/tools/rect.ts' 'ts'
Add-File 'packages/annotate/src/tools/arrow.ts' 'ts'
Add-File 'packages/annotate/src/tools/text.ts' 'ts'
Add-File 'packages/annotate/src/tools/blur.ts' 'ts' 60
Add-File 'apps/web/src/annotate/store.ts' 'ts' 80
Add-File 'apps/web/src/annotate/history.ts' 'ts'
Add-File 'apps/web/src/editor/extensions.ts' 'ts'
Add-File 'apps/web/src/editor/Editor.tsx' 'tsx'
Add-File 'apps/server/src/app.ts' 'ts'
Add-File 'apps/server/src/http.ts' 'ts'
Add-File 'apps/server/src/routes/edits.ts' 'ts'

[void]$sb.AppendLine("`n## Repo layout (git ls-files, trimmed)`n")
[void]$sb.AppendLine('~~~~')
Push-Location $root
[void]$sb.AppendLine(((git ls-files | Where-Object { $_ -match '^(apps|packages)/' -and $_ -notmatch '/test/|fixtures|golden' }) -join "`n"))
Pop-Location
[void]$sb.AppendLine('~~~~')

[IO.File]::WriteAllText($out, $sb.ToString(), (New-Object Text.UTF8Encoding($false)))
Write-Output "wrote $out ($((Get-Item $out).Length) bytes)"
