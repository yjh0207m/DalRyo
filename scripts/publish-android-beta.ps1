param(
  [string] $JavaHome = $env:JAVA_HOME
)

$ErrorActionPreference = 'Stop'
$repo = 'yjh0207m/DalRyo'
$root = Split-Path -Parent $PSScriptRoot
$output = Join-Path $root '.build-tmp/android-beta'
$android = Join-Path $root 'android'
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT }
if (-not $sdk) { throw 'Set ANDROID_HOME to the Android SDK directory.' }
$apkSigner = Join-Path $sdk 'build-tools/36.0.0/apksigner.bat'
$aapt = Join-Path $sdk 'build-tools/36.0.0/aapt.exe'
if (-not (Test-Path -LiteralPath $apkSigner) -or -not (Test-Path -LiteralPath $aapt)) {
  throw 'Android SDK Build Tools 36.0.0 is required.'
}
if (-not (Test-Path -LiteralPath (Join-Path $android 'app/google-services.json'))) {
  throw 'android/app/google-services.json is required to build DalRyo.'
}

$commit = git -C $root rev-parse HEAD
if ($LASTEXITCODE -ne 0) { throw 'Could not read the source commit.' }
$changes = git -C $root status --porcelain
if ($LASTEXITCODE -ne 0 -or $changes) {
  throw 'Commit the APK source changes before publishing a version tagged to them.'
}
gh api "repos/$repo/commits/$commit" --jq .sha | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Push the APK source commit to GitHub before publishing it.' }
$shortCommit = $commit.Substring(0, 8)
$now = [DateTimeOffset]::UtcNow
# Keep all beta version codes increasing while leaving room below Android's maximum.
$versionCode = [int]($now.ToUnixTimeSeconds() - 1577836800)
$versionStamp = $now.ToString('yyyyMMdd.HHmmss')
$versionName = "1.0-beta.$versionStamp"
$tag = "android-beta-$versionStamp-$shortCommit"
$assetName = "DalRyo-Android-$versionName.apk"
$asset = Join-Path $output $assetName

New-Item -ItemType Directory -Path $output -Force | Out-Null
$buildLock = [IO.File]::Open(
  (Join-Path $output 'publish.lock'), [IO.FileMode]::OpenOrCreate,
  [IO.FileAccess]::ReadWrite, [IO.FileShare]::None
)

try {
  $env:JAVA_HOME = $JavaHome
  $gradleSettings = Join-Path $root 'node_modules/@react-native/gradle-plugin/settings.gradle.kts'
  $original = [IO.File]::ReadAllBytes($gradleSettings)
  $settings = [Text.Encoding]::UTF8.GetString($original)
  # React Native bundles Foojay 0.5.0, which references a vendor removed in Gradle 9.
  $legacyResolver = 'plugins { id("org.gradle.toolchains.foojay-resolver-convention").version("0.5.0") }'
  $needsWorkaround = $settings.Contains($legacyResolver)

  Push-Location $android
  try {
    if ($needsWorkaround) {
      [IO.File]::WriteAllText($gradleSettings, $settings.Replace($legacyResolver, ''))
    }
    .\gradlew.bat :app:assembleRelease --console=plain "-PdalryoBetaVersionCode=$versionCode" "-PdalryoBetaVersionName=$versionName"
    if ($LASTEXITCODE -ne 0) { throw 'Android build failed.' }
    Copy-Item -LiteralPath 'app/build/outputs/apk/release/app-release.apk' -Destination $asset
  } finally {
    if ($needsWorkaround) { [IO.File]::WriteAllBytes($gradleSettings, $original) }
    Pop-Location
  }

  $signature = & $apkSigner verify --print-certs $asset
  $betaCertificate = 'fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c'
  if ($LASTEXITCODE -ne 0 -or -not ($signature -match "certificate SHA-256 digest: $betaCertificate")) {
    throw 'The APK is not signed with the existing public beta certificate.'
  }
  $package = & $aapt dump badging $asset | Select-String '^package:' | Select-Object -First 1
  if ($LASTEXITCODE -ne 0 -or $package.Line -notlike "*name='com.dalryo.app' versionCode='$versionCode' versionName='$versionName'*") {
    throw 'The APK identifier or version does not match the intended beta.'
  }
  $builtCommit = git -C $root rev-parse HEAD
  $buildChanges = git -C $root status --porcelain
  if ($LASTEXITCODE -ne 0 -or $builtCommit -ne $commit -or $buildChanges) {
    throw 'The checkout changed during the build. Rebuild before publishing.'
  }

  gh release create $tag $asset --repo $repo --target $commit --prerelease --latest=false `
    --title "달료 Android 베타 $versionStamp" --notes "Android 7.0 이상용 달료 베타 빌드입니다."
  if ($LASTEXITCODE -ne 0) { throw "GitHub publication failed. The verified APK is at $asset." }
} finally {
  $buildLock.Dispose()
}
