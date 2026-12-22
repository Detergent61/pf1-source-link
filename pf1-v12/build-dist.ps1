$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$manifestPath = Join-Path $PSScriptRoot 'module.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$output = Join-Path (Split-Path -Parent $PSScriptRoot) 'dist\pf1-v12'
New-Item -Path $output -ItemType Directory -Force | Out-Null
$archive = Join-Path $output ('{0}-{1}-pf1-v12.zip' -f $manifest.id, $manifest.version)
$files = @('module.json', 'LICENSE', 'CHANGELOG.md', 'README.md', 'source-link.mjs',
  'aggregate.mjs', 'inheritance.mjs', 'links.mjs', 'ui.mjs', 'source-link.css',
  'lang/en.json', 'template/controls.hbs')
$temp = Join-Path $output ([guid]::NewGuid().ToString('N') + '.tmp')
try {
  $zip = [IO.Compression.ZipFile]::Open($temp, 'Create')
  try {
    foreach ($file in $files) {
      $source = Join-Path $PSScriptRoot $file
      $entry = $manifest.id + '/' + $file
      [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $source, $entry, 'Optimal') | Out-Null
    }
  } finally { $zip.Dispose() }
  $zip = [IO.Compression.ZipFile]::OpenRead($temp)
  try {
    if ($zip.Entries.Count -ne $files.Count) { throw 'Unexpected file count' }
    foreach ($file in $files) {
      $entry = $zip.GetEntry($manifest.id + '/' + $file)
      $stream = $entry.Open()
      try { $stored = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
      finally { $stream.Dispose() }
      if ($stored -ne (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot $file)).Hash) {
        throw "Package check failed for $file"
      }
    }
  } finally { $zip.Dispose() }
  Move-Item -LiteralPath $temp -Destination $archive -Force
  Copy-Item -LiteralPath $manifestPath -Destination (Join-Path $output 'module.json') -Force
  Get-Item -LiteralPath $archive | Select-Object FullName,Length
} finally {
  if (Test-Path -LiteralPath $temp -PathType Leaf) { Remove-Item -LiteralPath $temp }
}
