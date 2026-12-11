# Creates one GitHub issue per "## Phase N" section of plans/phases.md.
# Skips a phase whose issue title already exists, so it is safe to re-run.
param([string] $Repo = 'lokeshrana9999/snapdoc')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$text = Get-Content (Join-Path $root 'plans\phases.md') -Raw -Encoding UTF8

foreach ($l in @(
  @{ n = 'phase'; c = '5319e7'; d = 'Build phase from plans/phases.md' },
  @{ n = 'P0'; c = 'b60205'; d = 'Must be flawless' },
  @{ n = 'P1'; c = 'fbca04'; d = 'Ambitious, ships after p0-complete' }
)) { gh label create $l.n --repo $Repo --color $l.c --description $l.d --force | Out-Null }

$existing = gh issue list --repo $Repo --state all --limit 100 --json title --jq '.[].title'
$sections = [regex]::Matches($text, '(?ms)^## (Phase \d+: [^\r\n]+)\r?\n(.*?)(?=^## |\z)')
foreach ($m in $sections) {
  $heading = $m.Groups[1].Value.Trim()
  $body = $m.Groups[2].Value.Trim()
  $title = ($heading -replace '\s*\(.*\)$', '')
  if ($existing -contains $title) { "skip: $title"; continue }
  $labels = @('phase')
  if ($heading -match '\bP0\b') { $labels += 'P0' } elseif ($heading -match '\bP1\b') { $labels += 'P1' }
  # Turn plain bullets into a task list; keep the schedule line from the heading.
  $sched = if ($heading -match '\((.*)\)') { "**Schedule:** $($Matches[1])`n`n" } else { '' }
  $body = ($body -replace '(?m)^- ', '- [ ] ') -replace '(?m)^([ \t]+)- ', '$1- [ ] '
  $full = "$sched$body`n`n---`nSource: [plans/phases.md](../blob/main/plans/phases.md), detail in [plans/ambitious-plan.md](../blob/main/plans/ambitious-plan.md)."
  $tmp = New-TemporaryFile
  [IO.File]::WriteAllText($tmp, $full, (New-Object Text.UTF8Encoding($false)))
  $url = gh issue create --repo $Repo --title $title --body-file $tmp --label ($labels -join ',')
  Remove-Item $tmp
  "$title -> $url"
}
