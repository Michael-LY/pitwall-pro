[CmdletBinding()]
param(
    [string]$Version = "",
    [string]$NotesFile = "",
    [switch]$SkipBuild,
    [switch]$SkipTests,
    [switch]$Draft,
    [switch]$Prerelease,
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"

function Write-Utf8NoBom {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Content
    )
    $utf8NoBom = New-Object System.Text.UTF8Encoding $false
    [System.IO.File]::WriteAllText($Path, $Content, $utf8NoBom)
}

function Get-Sha256Hex {
    param([Parameter(Mandatory = $true)][string]$Path)
    $sha256 = [System.Security.Cryptography.SHA256]::Create()
    $stream = [System.IO.File]::OpenRead($Path)
    try {
        $hashBytes = $sha256.ComputeHash($stream)
        return [System.BitConverter]::ToString($hashBytes).Replace("-", "").ToLowerInvariant()
    }
    finally {
        $stream.Dispose()
        $sha256.Dispose()
    }
}

function Test-DirWritable {
    param([string]$Path)
    if ([string]::IsNullOrWhiteSpace($Path)) {
        return $false
    }
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) {
        return $false
    }
    $probe = Join-Path $Path (".pitwall-temp-probe-{0}-{1}.tmp" -f $PID, [System.Guid]::NewGuid().ToString("N"))
    try {
        [System.IO.File]::WriteAllText($probe, "ok")
        [System.IO.File]::Delete($probe)
        return $true
    }
    catch {
        if (Test-Path -LiteralPath $probe) {
            Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue
        }
        return $false
    }
}

function Assert-CommandExists {
    param([Parameter(Mandatory = $true)][string]$Name)
    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
        throw "Required command '$Name' was not found in PATH."
    }
}

function Invoke-Native {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [string[]]$Arguments = @()
    )
    & $FilePath @Arguments
    if ($LASTEXITCODE -ne 0) {
        $argText = ($Arguments -join " ")
        throw "Command failed with exit code ${LASTEXITCODE}: $FilePath $argText"
    }
}

function Invoke-NativeQuietStatus {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [string[]]$Arguments = @()
    )
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        & $FilePath @Arguments 2>&1 | Out-Null
        return $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $prevPref
    }
}

function Get-CargoPackageVersion {
    param([Parameter(Mandatory = $true)][string]$CargoTomlContent)
    $inPackage = $false
    foreach ($line in ($CargoTomlContent -split "\r?\n")) {
        $trimmed = $line.Trim()
        if ($trimmed -match '^\[([^\]]+)\]$') {
            $inPackage = ($Matches[1].Trim() -eq "package")
            continue
        }
        if ($inPackage -and $trimmed -match '^version\s*=\s*"([^"]+)"') {
            return $Matches[1]
        }
    }
    throw "Could not find [package] version in src-tauri/Cargo.toml."
}

function Set-CargoPackageVersion {
    param(
        [Parameter(Mandatory = $true)][string]$CargoTomlContent,
        [Parameter(Mandatory = $true)][string]$NewVersion
    )
    $newline = if ($CargoTomlContent -match "\r\n") { "`r`n" } else { "`n" }
    $lines = $CargoTomlContent -split "\r?\n", -1
    $inPackage = $false
    $updated = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
        $trimmed = $lines[$i].Trim()
        if ($trimmed -match '^\[([^\]]+)\]$') {
            $inPackage = ($Matches[1].Trim() -eq "package")
            continue
        }
        if ($inPackage -and (-not $updated) -and ($lines[$i] -match '^(\s*version\s*=\s*")([^"]+)(".*)')) {
            $lines[$i] = $Matches[1] + $NewVersion + $Matches[3]
            $updated = $true
        }
    }
    if (-not $updated) {
        throw "Failed to update [package] version in src-tauri/Cargo.toml."
    }
    return ($lines -join $newline)
}

function Set-JsonVersion {
    param(
        [Parameter(Mandatory = $true)][string]$JsonContent,
        [Parameter(Mandatory = $true)][string]$NewVersion
    )
    $regex = [regex]'(?m)^(\s*"version"\s*:\s*")([^"]+)(")'
    if (-not $regex.IsMatch($JsonContent)) {
        throw "Could not find `"version`" field in JSON file."
    }
    return $regex.Replace($JsonContent, ('${1}' + $NewVersion + '${3}'), 1)
}

function Get-PackageLockVersions {
    param([Parameter(Mandatory = $true)][string]$JsonContent)
    $rootMatch = [regex]::Match($JsonContent, '(?m)^(\s*"version"\s*:\s*")([^"]+)(")')
    if (-not $rootMatch.Success) {
        throw "Could not find top-level `"version`" field in package-lock.json."
    }
    $pkgMatch = [regex]::Match($JsonContent, '(?ms)("packages"\s*:\s*\{\s*""\s*:\s*\{[^{}]*?"version"\s*:\s*")([^"]+)(")')
    if (-not $pkgMatch.Success) {
        throw "Could not find packages[`"`"].version field in package-lock.json."
    }
    return @{
        Root = $rootMatch.Groups[2].Value
        Package = $pkgMatch.Groups[2].Value
    }
}

function Set-PackageLockVersion {
    param(
        [Parameter(Mandatory = $true)][string]$JsonContent,
        [Parameter(Mandatory = $true)][string]$NewVersion
    )
    $updated = Set-JsonVersion -JsonContent $JsonContent -NewVersion $NewVersion
    $pkgRootRegex = [regex]'(?ms)("packages"\s*:\s*\{\s*""\s*:\s*\{[^{}]*?"version"\s*:\s*")([^"]+)(")'
    if (-not $pkgRootRegex.IsMatch($updated)) {
        throw "Could not find packages[`"`"].version field in package-lock.json."
    }
    return $pkgRootRegex.Replace($updated, ('${1}' + $NewVersion + '${3}'), 1)
}

$RepoRoot = Split-Path -Parent $PSScriptRoot
$StagingDir = $null
$PushedLocation = $false
$OrigTemp = $env:TEMP
$OrigTmp = $env:TMP
$OrigTmpDir = $env:TMPDIR
$TempOverridden = $false

try {
    $ResolvedNotesFile = ""
    if (-not [string]::IsNullOrWhiteSpace($NotesFile)) {
        if (-not (Test-Path -LiteralPath $NotesFile)) {
            $candidate = Join-Path $RepoRoot $NotesFile
            if (-not (Test-Path -LiteralPath $candidate)) {
                throw "NotesFile not found: $NotesFile"
            }
            $ResolvedNotesFile = (Resolve-Path -LiteralPath $candidate).Path
        }
        else {
            $ResolvedNotesFile = (Resolve-Path -LiteralPath $NotesFile).Path
        }
    }

    Push-Location $RepoRoot
    $PushedLocation = $true

    # Ensure TEMP/TMP is writable (avoids rusqlite/cc build-script & staging failures in restricted shells)
    if (-not (Test-DirWritable -Path $env:TEMP)) {
        $fallbackTemp = Join-Path $RepoRoot "src-tauri\target\tmp"
        New-Item -ItemType Directory -Path $fallbackTemp -Force | Out-Null
        if (-not (Test-DirWritable -Path $fallbackTemp)) {
            throw "Neither TEMP ('$($env:TEMP)') nor fallback temp directory ('$fallbackTemp') is writable."
        }
        $env:TEMP = $fallbackTemp
        $env:TMP = $fallbackTemp
        $env:TMPDIR = $fallbackTemp
        $TempOverridden = $true
        Write-Host "==> TEMP is not writable; using fallback temp directory: $fallbackTemp"
    }

    # 1. Environment & toolchain checks
    $cargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
    if (Test-Path -LiteralPath $cargoBin) {
        $pathEntries = $env:PATH -split ";" | Where-Object { $_ }
        $hasCargoBin = $false
        foreach ($entry in $pathEntries) {
            if ($entry.TrimEnd("\").Equals($cargoBin.TrimEnd("\"), [System.StringComparison]::OrdinalIgnoreCase)) {
                $hasCargoBin = $true
                break
            }
        }
        if (-not $hasCargoBin) {
            $env:PATH = "$cargoBin;$env:PATH"
        }
    }

    foreach ($cmd in @("git", "node", "npm", "cargo")) {
        Assert-CommandExists -Name $cmd
    }

    $ghAvailable = [bool](Get-Command "gh" -ErrorAction SilentlyContinue)
    $ghReady = $false
    if (-not $ghAvailable) {
        if ($DryRun) {
            Write-Warning "[DRY-RUN] Required command 'gh' was not found in PATH (would abort in non-dry-run)."
        }
        else {
            throw "Required command 'gh' was not found in PATH."
        }
    }
    else {
        Write-Host "==> Checking GitHub CLI authentication..."
        if ($DryRun) {
            $authExit = Invoke-NativeQuietStatus -FilePath "gh" -Arguments @("auth", "status")
            if ($authExit -eq 0) {
                $ghReady = $true
            }
            else {
                Write-Warning "[DRY-RUN] GitHub CLI is not authenticated (would abort in non-dry-run). Run 'gh auth login'."
            }
        }
        else {
            Invoke-Native -FilePath "gh" -Arguments @("auth", "status")
            $ghReady = $true
        }
    }

    # 2. Resolve & validate SemVer version
    $packageJsonPath = Join-Path $RepoRoot "package.json"
    $packageLockPath = Join-Path $RepoRoot "package-lock.json"
    $tauriConfPath = Join-Path $RepoRoot "src-tauri\tauri.conf.json"
    $cargoTomlPath = Join-Path $RepoRoot "src-tauri\Cargo.toml"

    $packageJsonRaw = [System.IO.File]::ReadAllText($packageJsonPath, (New-Object System.Text.UTF8Encoding $false))
    $packageJsonObj = $packageJsonRaw | ConvertFrom-Json

    if ([string]::IsNullOrWhiteSpace($Version)) {
        $Version = [string]$packageJsonObj.version
    }
    $Version = $Version.Trim() -replace '^[vV]', ''

    if ($Version -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') {
        throw "Invalid SemVer version '$Version'. Expected format: X.Y.Z or X.Y.Z-prerelease"
    }
    $Tag = "v$Version"
    Write-Host "==> Target release: PitWall Pro $Tag (version $Version)"
    if ($DryRun) {
        Write-Host "==> [DRY-RUN] No git, file, tag, or GitHub mutations will be performed."
    }

    # 3. Verify clean git working tree
    $gitStatus = git status --porcelain
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to query git working tree status."
    }
    if ($gitStatus) {
        $statusText = ($gitStatus -join "`n")
        if ($DryRun) {
            Write-Warning "[DRY-RUN] Git working tree is not clean (would abort in non-dry-run):`n$statusText"
        }
        else {
            throw "Git working tree is dirty. Commit or stash changes before releasing:`n$statusText"
        }
    }

    # 4. Sync version across package.json, package-lock.json, src-tauri/tauri.conf.json, src-tauri/Cargo.toml
    $packageLockRaw = [System.IO.File]::ReadAllText($packageLockPath, (New-Object System.Text.UTF8Encoding $false))
    $packageLockVers = Get-PackageLockVersions -JsonContent $packageLockRaw
    $tauriConfRaw = [System.IO.File]::ReadAllText($tauriConfPath, (New-Object System.Text.UTF8Encoding $false))
    $tauriConfObj = $tauriConfRaw | ConvertFrom-Json
    $cargoTomlRaw = [System.IO.File]::ReadAllText($cargoTomlPath, (New-Object System.Text.UTF8Encoding $false))

    $pkgVer = [string]$packageJsonObj.version
    $pkgLockRootVer = [string]$packageLockVers.Root
    $pkgLockPkgVer = [string]$packageLockVers.Package
    $tauriVer = [string]$tauriConfObj.version
    $cargoVer = Get-CargoPackageVersion -CargoTomlContent $cargoTomlRaw

    $needsSync = ($pkgVer -ne $Version) -or ($pkgLockRootVer -ne $Version) -or ($pkgLockPkgVer -ne $Version) -or ($tauriVer -ne $Version) -or ($cargoVer -ne $Version)
    if ($needsSync) {
        Write-Host "==> Version mismatch detected (package.json=$pkgVer, package-lock.json=$pkgLockRootVer/$pkgLockPkgVer, tauri.conf.json=$tauriVer, Cargo.toml=$cargoVer) -> syncing to $Version"
        if ($DryRun) {
            Write-Host "[DRY-RUN] Would update package.json, package-lock.json, src-tauri/tauri.conf.json, src-tauri/Cargo.toml to $Version"
            Write-Host "[DRY-RUN] Would run: cargo check --manifest-path src-tauri/Cargo.toml"
            Write-Host "[DRY-RUN] Would commit: chore(release): bump version to $Tag"
        }
        else {
            if ($pkgVer -ne $Version) {
                $updatedPkg = Set-JsonVersion -JsonContent $packageJsonRaw -NewVersion $Version
                Write-Utf8NoBom -Path $packageJsonPath -Content $updatedPkg
            }
            if (($pkgLockRootVer -ne $Version) -or ($pkgLockPkgVer -ne $Version)) {
                $updatedLock = Set-PackageLockVersion -JsonContent $packageLockRaw -NewVersion $Version
                Write-Utf8NoBom -Path $packageLockPath -Content $updatedLock
            }
            if ($tauriVer -ne $Version) {
                $updatedTauri = Set-JsonVersion -JsonContent $tauriConfRaw -NewVersion $Version
                Write-Utf8NoBom -Path $tauriConfPath -Content $updatedTauri
            }
            if ($cargoVer -ne $Version) {
                $updatedCargo = Set-CargoPackageVersion -CargoTomlContent $cargoTomlRaw -NewVersion $Version
                Write-Utf8NoBom -Path $cargoTomlPath -Content $updatedCargo
            }
            Write-Host "==> Refreshing Cargo.lock via cargo check..."
            Invoke-Native -FilePath "cargo" -Arguments @("check", "--manifest-path", "src-tauri/Cargo.toml")
            Invoke-Native -FilePath "git" -Arguments @("add", "package.json", "package-lock.json", "src-tauri/tauri.conf.json", "src-tauri/Cargo.toml", "src-tauri/Cargo.lock")
            Invoke-Native -FilePath "git" -Arguments @("commit", "-m", "chore(release): bump version to $Tag")
        }
    }
    else {
        Write-Host "==> All manifest versions already match $Version."
    }

    # 5. Preflight tests
    if ($SkipTests) {
        Write-Host "==> Skipping tests (-SkipTests)."
    }
    elseif ($DryRun) {
        Write-Host "[DRY-RUN] Would run: cargo test --manifest-path src-tauri/Cargo.toml"
        Write-Host "[DRY-RUN] Would run: cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings"
        Write-Host "[DRY-RUN] Would run: npm run typecheck"
        Write-Host "[DRY-RUN] Would run: npm test"
    }
    else {
        Write-Host "==> Running Rust backend tests (cargo test)..."
        Invoke-Native -FilePath "cargo" -Arguments @("test", "--manifest-path", "src-tauri/Cargo.toml")
        Write-Host "==> Running Rust clippy (cargo clippy --all-targets -- -D warnings)..."
        Invoke-Native -FilePath "cargo" -Arguments @("clippy", "--manifest-path", "src-tauri/Cargo.toml", "--all-targets", "--", "-D", "warnings")
        Write-Host "==> Running TypeScript typecheck (npm run typecheck)..."
        Invoke-Native -FilePath "npm" -Arguments @("run", "typecheck")
        Write-Host "==> Running frontend tests (npm test)..."
        Invoke-Native -FilePath "npm" -Arguments @("test")
    }

    # 6. Build
    if ($SkipBuild) {
        Write-Host "==> Skipping Tauri build (-SkipBuild)."
    }
    elseif ($DryRun) {
        Write-Host "[DRY-RUN] Would run: npm run tauri build"
    }
    else {
        Write-Host "==> Building PitWall Pro release bundle (npm run tauri build)..."
        Invoke-Native -FilePath "npm" -Arguments @("run", "tauri", "build")
    }

    # 7. Verify & stage release assets
    $nsisSrc = Join-Path $RepoRoot "src-tauri\target\release\bundle\nsis\PitWall Pro_${Version}_x64-setup.exe"
    $msiSrc = Join-Path $RepoRoot "src-tauri\target\release\bundle\msi\PitWall Pro_${Version}_x64_en-US.msi"
    $portableSrc = Join-Path $RepoRoot "src-tauri\target\release\pitwall-pro.exe"

    $nsisName = "PitWall Pro_${Version}_x64-setup.exe"
    $msiName = "PitWall Pro_${Version}_x64_en-US.msi"
    $portableName = "PitWall-Pro_${Version}_x64-portable.exe"

    $StagingDir = Join-Path $env:TEMP "pitwall-release-$Version-$(Get-Random)"

    if ($DryRun) {
        Write-Host "[DRY-RUN] Staging directory would be: $StagingDir"
        foreach ($pair in @(
                @{ Src = $nsisSrc; Dest = $nsisName },
                @{ Src = $msiSrc; Dest = $msiName },
                @{ Src = $portableSrc; Dest = $portableName }
            )) {
            $existsTag = if (Test-Path -LiteralPath $pair.Src) { "EXISTS" } else { "MISSING" }
            Write-Host "[DRY-RUN] Asset $($pair.Dest) <- $($pair.Src) [$existsTag]"
        }
        Write-Host "[DRY-RUN] Would generate SHA256SUMS.txt for all 3 binaries."
    }
    else {
        foreach ($src in @($nsisSrc, $msiSrc, $portableSrc)) {
            if (-not (Test-Path -LiteralPath $src)) {
                throw "Expected build artifact not found: $src"
            }
        }

        New-Item -ItemType Directory -Path $StagingDir -Force | Out-Null

        $assetSpecs = @(
            @{ Src = $nsisSrc; Name = $nsisName },
            @{ Src = $msiSrc; Name = $msiName },
            @{ Src = $portableSrc; Name = $portableName }
        )

        $stagedFiles = @()
        $hashLines = @()
        foreach ($spec in $assetSpecs) {
            $destPath = Join-Path $StagingDir $spec.Name
            Copy-Item -LiteralPath $spec.Src -Destination $destPath -Force
            $hash = Get-Sha256Hex -Path $destPath
            $hashLines += "$hash  $($spec.Name)"
            $stagedFiles += $destPath
            Write-Host "==> Staged $($spec.Name) (sha256: $hash)"
        }

        $sumsPath = Join-Path $StagingDir "SHA256SUMS.txt"
        $sumsContent = ($hashLines -join "`n") + "`n"
        Write-Utf8NoBom -Path $sumsPath -Content $sumsContent
        $stagedFiles += $sumsPath
        Write-Host "==> Generated SHA256SUMS.txt"
    }

    # 8. Tag & Push
    $tagCheckExit = Invoke-NativeQuietStatus -FilePath "git" -Arguments @("rev-parse", "-q", "--verify", "refs/tags/$Tag")
    $tagExists = ($tagCheckExit -eq 0)
    $currentHead = (& git rev-parse HEAD).Trim()
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to resolve HEAD commit SHA."
    }
    $currentBranch = (& git symbolic-ref --quiet --short HEAD 2>$null)
    $isDetachedHead = ($LASTEXITCODE -ne 0) -or [string]::IsNullOrWhiteSpace($currentBranch)
    if (-not $isDetachedHead) {
        $currentBranch = $currentBranch.Trim()
    }

    if ($tagExists) {
        $tagCommit = (& git rev-parse "refs/tags/$Tag^{commit}").Trim()
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to resolve commit SHA for existing tag $Tag."
        }
        if ($tagCommit -ne $currentHead) {
            $mismatchMsg = "Tag $Tag points to $tagCommit, which does not match HEAD ($currentHead)."
            if ($DryRun) {
                Write-Warning "[DRY-RUN] $mismatchMsg (would abort in non-dry-run)."
            }
            else {
                throw $mismatchMsg
            }
        }
    }

    if ($DryRun) {
        if ($tagExists) {
            Write-Host "[DRY-RUN] Git tag $Tag already exists locally."
        }
        else {
            Write-Host "[DRY-RUN] Would create annotated tag: git tag -a $Tag -m `"Release PitWall Pro $Tag`""
        }
        if ($isDetachedHead) {
            Write-Warning "[DRY-RUN] Detached HEAD detected; would push tag $Tag only (skipping branch push)."
        }
        else {
            Write-Host "[DRY-RUN] Would run: git push origin $currentBranch"
        }
        Write-Host "[DRY-RUN] Would run: git push origin $Tag"
    }
    else {
        if (-not $tagExists) {
            Write-Host "==> Creating annotated tag $Tag..."
            Invoke-Native -FilePath "git" -Arguments @("tag", "-a", $Tag, "-m", "Release PitWall Pro $Tag")
        }
        else {
            Write-Host "==> Tag $Tag already exists locally at HEAD; reusing."
        }
        if ($isDetachedHead) {
            Write-Warning "Detached HEAD detected; pushing tag $Tag without pushing a branch."
        }
        else {
            Write-Host "==> Pushing branch $currentBranch to origin..."
            Invoke-Native -FilePath "git" -Arguments @("push", "origin", $currentBranch)
        }
        Write-Host "==> Pushing tag $Tag to origin..."
        Invoke-Native -FilePath "git" -Arguments @("push", "origin", $Tag)
    }

    # 9. Create / update GitHub Release
    $releaseExists = $false
    if ($ghReady) {
        $releaseCheckExit = Invoke-NativeQuietStatus -FilePath "gh" -Arguments @("release", "view", $Tag)
        $releaseExists = ($releaseCheckExit -eq 0)
    }

    if ($DryRun) {
        if (-not $ghReady) {
            Write-Host "[DRY-RUN] Skipping GitHub Release lookup (gh CLI unavailable or not authenticated)."
        }
        elseif ($releaseExists) {
            Write-Host "[DRY-RUN] GitHub Release $Tag already exists; would run: gh release upload $Tag <staged files...> --clobber"
        }
        else {
            $modeNote = if ($ResolvedNotesFile) { "--notes-file `"$ResolvedNotesFile`"" } else { "--generate-notes --notes <summary>" }
            $flags = @()
            if ($Draft) { $flags += "--draft" }
            if ($Prerelease) { $flags += "--prerelease" }
            $flagText = ($flags -join " ")
            Write-Host "[DRY-RUN] Would run: gh release create $Tag <staged files...> --title `"PitWall Pro $Tag`" $modeNote $flagText"
        }
    }
    else {
        if ($releaseExists) {
            Write-Host "==> GitHub Release $Tag already exists; uploading assets with --clobber..."
            $uploadArgs = @("release", "upload", $Tag) + $stagedFiles + @("--clobber")
            Invoke-Native -FilePath "gh" -Arguments $uploadArgs
        }
        else {
            Write-Host "==> Creating GitHub Release $Tag..."
            $createArgs = @("release", "create", $Tag) + $stagedFiles + @("--title", "PitWall Pro $Tag")
            if ($ResolvedNotesFile) {
                $createArgs += @("--notes-file", $ResolvedNotesFile)
            }
            else {
                $summaryNotes = @"
### PitWall Pro $Tag (Windows x64)

- **NSIS Installer:** ``$nsisName``
- **MSI Installer:** ``$msiName``
- **Portable Executable:** ``$portableName``
- **Checksums:** ``SHA256SUMS.txt`` (SHA-256)
"@
                $createArgs += @("--generate-notes", "--notes", $summaryNotes)
            }
            if ($Draft) {
                $createArgs += "--draft"
            }
            if ($Prerelease) {
                $createArgs += "--prerelease"
            }
            Invoke-Native -FilePath "gh" -Arguments $createArgs
        }

        # 10. Print live GitHub Release URL
        $releaseUrl = & gh release view $Tag --json url --jq .url
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to retrieve GitHub Release URL for $Tag."
        }
        Write-Host "==> Release published: $releaseUrl"
    }
}
finally {
    if ($StagingDir -and (Test-Path -LiteralPath $StagingDir)) {
        Remove-Item -LiteralPath $StagingDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    if ($TempOverridden) {
        $env:TEMP = $OrigTemp
        $env:TMP = $OrigTmp
        $env:TMPDIR = $OrigTmpDir
    }
    if ($PushedLocation) {
        Pop-Location
    }
}
