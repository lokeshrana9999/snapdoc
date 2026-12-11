# Builds plans/ai-inline/astra_prompt.md: brief head + current plan + CLI probes + the repo files Astra needs, inlined.
$here = $PSScriptRoot
$root = Split-Path -Parent (Split-Path -Parent $here)
$out = Join-Path $here 'astra_prompt.md'
$sb = New-Object System.Text.StringBuilder
[void]$sb.Append((Get-Content (Join-Path $here 'astra_brief_head.md') -Raw -Encoding UTF8))

function Add-File([string] $rel, [string] $lang, [int] $maxLines = 0) {
  $lines = Get-Content (Join-Path $root $rel) -Encoding UTF8
  $note = ''
  if ($maxLines -gt 0 -and $lines.Count -gt $maxLines) { $lines = $lines[0..($maxLines - 1)]; $note = " (first $maxLines lines)" }
  [void]$sb.AppendLine("`n## File: $rel$note`n")
  [void]$sb.AppendLine("~~~~$lang")
  [void]$sb.AppendLine(($lines -join "`n"))
  [void]$sb.AppendLine('~~~~')
}

Add-File 'plans/ai-inline-plan.md' 'markdown'
Add-File 'plans/ai-inline/cli-probes.md' 'markdown'
Add-File 'assignment/ASSIGNMENT.md' 'markdown'
Add-File 'plans/phases.md' 'markdown'
Add-File 'docs/DECISIONS.md' 'markdown'
Add-File 'plans/ambitious-plan.md' 'markdown' 60
Add-File 'packages/contracts/src/index.ts' 'ts'
Add-File 'packages/markdown/src/index.ts' 'ts'
Add-File 'apps/web/src/editor/extensions.ts' 'ts'
Add-File 'apps/web/src/editor/Editor.tsx' 'tsx'
Add-File 'apps/web/src/editor/Toolbar.tsx' 'tsx'
Add-File 'apps/web/src/editor/useDocSession.ts' 'ts'
Add-File 'apps/server/src/app.ts' 'ts'
Add-File 'apps/server/src/http.ts' 'ts'

[IO.File]::WriteAllText($out, $sb.ToString(), (New-Object Text.UTF8Encoding($false)))
Write-Output "wrote $out ($((Get-Item $out).Length) bytes)"
