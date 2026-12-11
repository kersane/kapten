<#
.SYNOPSIS
  Kapten's code tools on a Windows machine where your code is: ripgrep, universal-ctags and, with
  the .NET SDK, cs-symbols. For your user only (no administrator), in ~\.local\bin.

.DESCRIPTION
  What uses what (the same as extras/install-tools.sh on Linux and macOS):
    Go to File (Ctrl+P), Search          rg (ripgrep)
    Go to Symbol "@" / "#" (TypeScript…) ctags (universal-ctags)
    Go to Symbol "@" / "#" (C#)          cs-symbols (built here from extras\tools\cs-symbols)
    F12, Shift+F12, Ctrl+click           lsp-bridge (extras\tools\lsp-bridge; needs Node) and the language
                                         servers: csharp-ls (.NET SDK), typescript-language-server (npm)

  Downloads come from the projects' own GitHub releases and are checked against the SHA-256 that
  GitHub records for them. What is already installed is left alone; cs-symbols is built again
  when its sources changed. Kapten's mods run these through Git's sh, so Git for Windows must be
  installed (Herdr needs it on Windows anyway).

.EXAMPLE
  pwsh -File extras\install-tools.ps1 -Check   # what is there, what is missing; changes nothing
  pwsh -File extras\install-tools.ps1          # install what is missing
#>
param(
  [switch]$Check,
  # Where the programs go, and where cs-symbols' build is kept.
  [string]$Bin = (Join-Path $HOME ".local\bin"),
  [string]$Share = (Join-Path $HOME ".local\share"),
  # Leave the user PATH alone (the folder is added to it otherwise).
  [switch]$NoPath,
  # Leave the language servers alone (csharp-ls, typescript-language-server: global installs).
  [switch]$SkipServers
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$here = $PSScriptRoot
$arm = $env:PROCESSOR_ARCHITECTURE -eq "ARM64"

function Say([string]$what, [string]$state) { "{0,-28} {1}" -f $what, $state }
# A program on the PATH or in $Bin.
function Find-Tool([string]$name) {
  $local = Join-Path $Bin "$name.exe"
  if (Test-Path $local) { return $local }
  $c = Get-Command $name -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c) { return $c.Source }
  return $null
}

# A release asset matching $pattern that has a recorded SHA-256: from the latest release, or
# from the newest few ($Newest: ctags-win32's "latest" is an old one without checksums).
function Get-Asset([string]$repo, [string]$pattern, [switch]$Newest) {
  $url = if ($Newest) { "https://api.github.com/repos/$repo/releases?per_page=5" } else { "https://api.github.com/repos/$repo/releases/latest" }
  $releases = @(Invoke-RestMethod -Uri $url -Headers @{ "User-Agent" = "kapten-setup" })
  foreach ($r in $releases) {
    foreach ($a in $r.assets) { if ($a.name -match $pattern -and $a.digest) { return $a } }
  }
  return $null
}

# Downloads a .zip asset, checks it, and puts the named programs from it in $Bin.
function Install-Zip([string]$repo, [string]$pattern, [string[]]$exes, [switch]$Newest) {
  $a = Get-Asset $repo $pattern -Newest:$Newest
  if (-not $a) { Say $exes[0] "no checked release found for this machine: install it yourself"; return }
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("kapten-" + [guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    $zip = Join-Path $tmp "a.zip"
    Invoke-WebRequest -Uri $a.browser_download_url -OutFile $zip -UseBasicParsing
    $sum = (Get-FileHash -Path $zip -Algorithm SHA256).Hash.ToLowerInvariant()
    if ("sha256:$sum" -ne $a.digest) { Say $exes[0] "checksum mismatch: not installed"; return }
    Expand-Archive -Path $zip -DestinationPath (Join-Path $tmp "x")
    New-Item -ItemType Directory -Force -Path $Bin | Out-Null
    foreach ($exe in $exes) {
      $found = Get-ChildItem -Path (Join-Path $tmp "x") -Recurse -Filter $exe | Select-Object -First 1
      if ($found) { Copy-Item -Path $found.FullName -Destination (Join-Path $Bin $exe) -Force }
    }
    Say $exes[0] "installed in $Bin ($($a.name))"
  } finally {
    Remove-Item -Path $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}

# ripgrep
$rg = Find-Tool "rg"
if ($rg) { Say "rg" ("ok (" + ((& $rg --version) | Select-Object -First 1) + ")") }
elseif ($Check) { Say "rg" "missing" }
else { Install-Zip "BurntSushi/ripgrep" ($(if ($arm) { "aarch64-pc-windows-msvc\.zip$" } else { "x86_64-pc-windows-msvc\.zip$" })) @("rg.exe") }

# universal-ctags: x64 also on ARM64 Windows, which runs it emulated (there is no ARM64 build)
$ctags = Find-Tool "ctags"
$universal = $ctags -and (((& $ctags --version 2>$null) | Select-Object -First 1) -match "Universal")
if ($universal) { $v = (& $ctags --version) | Select-Object -First 1; Say "ctags" ("ok (" + $v.Substring(0, [Math]::Min(40, $v.Length)) + ")") }
elseif ($Check) { Say "ctags" "missing" }
else { Install-Zip "universal-ctags/ctags-win32" "^ctags-[^-]+-x64\.zip$" @("ctags.exe", "readtags.exe") -Newest }

# cs-symbols: C#, with the .NET SDK. Built from these sources; their checksum is kept beside the
# build, and a change builds it again.
$dotnet = Get-Command dotnet -ErrorAction SilentlyContinue
$sdks = if ($dotnet) { (& dotnet --list-sdks 2>$null) } else { $null }
if (-not $sdks) { Say "cs-symbols" "skipped: no .NET SDK here (only needed for C#)" }
else {
  $src = Join-Path $here "tools\cs-symbols"
  $files = @("Program.cs", "cs-symbols.csproj") | ForEach-Object { Join-Path $src $_ }
  $want = (Get-FileHash -InputStream ([IO.MemoryStream]::new([Text.Encoding]::UTF8.GetBytes((($files | ForEach-Object { Get-Content -Raw $_ }) -join "`n"))))).Hash
  $app = Join-Path $Share "cs-symbols\app"
  $sumFile = Join-Path $Share "cs-symbols\source.sha256"
  $have = if (Test-Path $sumFile) { (Get-Content -Raw $sumFile).Trim() } else { "" }
  $built = Test-Path (Join-Path $app "cs-symbols.exe")
  if ($built -and $have -eq $want) { Say "cs-symbols" "ok" }
  elseif ($Check) { Say "cs-symbols" ($(if ($built) { "older build: would be rebuilt" } else { "missing" })) }
  else {
    $rid = if ($arm) { "win-arm64" } else { "win-x64" }
    $env:DOTNET_NOLOGO = "1"; $env:DOTNET_GENERATE_ASPNET_CERTIFICATE = "false"
    & dotnet publish $src -c Release -r $rid --self-contained false -p:PublishReadyToRun=true -o $app --nologo -v q | Out-Null
    if ($LASTEXITCODE -ne 0) { Say "cs-symbols" "the build failed: run dotnet publish $src yourself to see why" }
    else {
      New-Item -ItemType Directory -Force -Path $Bin | Out-Null
      $exe = Join-Path $app "cs-symbols.exe"
      # For PowerShell and cmd, and for Git's sh (Kapten's mods): a Windows path as sh writes it.
      [IO.File]::WriteAllText((Join-Path $Bin "cs-symbols.cmd"), "@`"$exe`" %*`r`n")
      $posix = "/" + $exe.Substring(0, 1).ToLowerInvariant() + $exe.Substring(2).Replace("\", "/")
      [IO.File]::WriteAllText((Join-Path $Bin "cs-symbols"), "#!/bin/sh`nexec `"$posix`" `"`$@`"`n")
      [IO.File]::WriteAllText($sumFile, $want)
      Say "cs-symbols" "built and installed in $Bin"
    }
  }
}

# lsp-bridge: Node. Updated when this package's differs; a bridge running the old one is stopped
# (the next question starts the new). Launchers for PowerShell/cmd and for Git's sh (the mods).
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Say "lsp-bridge" "skipped: no Node here (F12 / Shift+F12 need it)" }
else {
  $srcB = Join-Path $here "tools\lsp-bridge\lsp-bridge.mjs"
  $dirB = Join-Path $Share "lsp-bridge"
  $dstB = Join-Path $dirB "lsp-bridge.mjs"
  $current = (Test-Path $dstB) -and ((Get-FileHash $srcB).Hash -eq (Get-FileHash $dstB).Hash)
  if ($current -and (Test-Path (Join-Path $Bin "lsp-bridge.cmd"))) { Say "lsp-bridge" "ok" }
  elseif ($Check) { Say "lsp-bridge" ($(if (Test-Path $dstB) { "older version: would be updated" } else { "missing" })) }
  else {
    if (Test-Path $dstB) { try { & $node.Source $dstB query '{"op":"stop"}' | Out-Null } catch { } }
    New-Item -ItemType Directory -Force -Path $dirB, $Bin | Out-Null
    Copy-Item -Path $srcB -Destination $dstB -Force
    [IO.File]::WriteAllText((Join-Path $Bin "lsp-bridge.cmd"), "@node `"$dstB`" %*`r`n")
    $posixB = "/" + $dstB.Substring(0, 1).ToLowerInvariant() + $dstB.Substring(2).Replace("\", "/")
    [IO.File]::WriteAllText((Join-Path $Bin "lsp-bridge"), "#!/bin/sh`nexec node `"$posixB`" `"`$@`"`n")
    Say "lsp-bridge" "installed in $Bin"
  }
}

# The language servers lsp-bridge starts: global installs for your user.
if ($SkipServers) { Say "language servers" "skipped (-SkipServers)" }
else {
  if (-not $sdks) { Say "csharp-ls" "skipped: no .NET SDK here (only needed for C#)" }
  elseif ((Get-Command csharp-ls -ErrorAction SilentlyContinue) -or (Test-Path (Join-Path $HOME ".dotnet\tools\csharp-ls.exe"))) { Say "csharp-ls" "ok" }
  elseif ($Check) { Say "csharp-ls" "missing" }
  else {
    & dotnet tool install -g csharp-ls --version 0.28.0 | Out-Null
    Say "csharp-ls" ($(if ($LASTEXITCODE -eq 0) { "installed (0.28.0)" } else { "install failed: run dotnet tool install -g csharp-ls --version 0.28.0" }))
  }
  $npm = Get-Command npm -ErrorAction SilentlyContinue
  if (-not $npm) { Say "typescript-language-server" "skipped: no npm here (only needed for TypeScript)" }
  else {
    $root = (& npm root -g 2>$null | Select-Object -First 1)
    if ($root -and (Test-Path (Join-Path $root "typescript-language-server\lib\cli.mjs"))) { Say "typescript-language-server" "ok" }
    elseif ($Check) { Say "typescript-language-server" "missing" }
    else {
      # TypeScript 6 as the fallback: 7 has no tsserver. A project's own typescript is used first.
      & npm i -g typescript-language-server@6 typescript@6 2>$null | Out-Null
      Say "typescript-language-server" ($(if ($LASTEXITCODE -eq 0) { "installed (with typescript@6)" } else { "install failed: run npm i -g typescript-language-server@6 typescript@6" }))
    }
  }
}
if (-not (Get-Command sh -ErrorAction SilentlyContinue) -and -not (Test-Path "$env:ProgramFiles\Git\usr\bin\sh.exe")) {
  Say "Git for Windows" "missing: Kapten's mods run these tools through its sh"
}

# The folder on the user PATH, so these are found (new terminals see it; Herdr after a restart).
if (-not $Check -and -not $NoPath) {
  $user = [Environment]::GetEnvironmentVariable("Path", "User")
  $parts = @($user -split ";" | Where-Object { $_ })
  if ($parts -notcontains $Bin) {
    [Environment]::SetEnvironmentVariable("Path", (@($Bin) + $parts) -join ";", "User")
    Say "PATH" "$Bin added for your user (new terminals and Herdr after a restart see it)"
  }
}
