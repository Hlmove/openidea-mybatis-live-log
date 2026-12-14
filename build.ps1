# @author houjinbao
# 使用 Rust 的 wasm32-wasip2 目标构建，再按 OpenIDEA 插件包格式写入相对路径。
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    cargo build --release --locked --target wasm32-wasip2
    if ($LASTEXITCODE -ne 0) { throw 'WebAssembly build failed.' }
    $target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { 'target' }
    New-Item -ItemType Directory -Path 'dist' -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $target 'wasm32-wasip2/release/mybatis_live_log.wasm') -Destination 'dist/plugin.wasm' -Force
    $manifest = Get-Content -LiteralPath 'plugin.toml' -Raw
    $id = [regex]::Match($manifest, '(?m)^id = "([\w.-]+)"').Groups[1].Value
    $version = [regex]::Match($manifest, '(?m)^version = "([\d.]+)"').Groups[1].Value
    if (-not $id -or -not $version) { throw 'Missing plugin id or version.' }
    $output = Join-Path $PSScriptRoot "$id-$version.oiplugin"
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $files = @('plugin.toml', 'dist/plugin.wasm', 'icon.svg', 'web/index.html', 'web/panel.css', 'web/panel.js', 'web/sql.js', 'web/editor.js', 'LICENSE', 'README.md')
    # 先创建完整临时包，再替换本次构建的同版本产物。
    $temp = "$output.$([guid]::NewGuid().ToString('N')).tmp"
    $zip = [System.IO.Compression.ZipFile]::Open($temp, [System.IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($name in $files) {
            $path = Join-Path $PSScriptRoot $name
            [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $path, $name) | Out-Null
        }
        # 根目录的 Apache 2.0 许可同时适用于插件和随组件提供的 OpenIDEA SDK。
    } finally { $zip.Dispose() }
    Move-Item -LiteralPath $temp -Destination $output -Force
    Get-Item -LiteralPath $output | Select-Object FullName, Length
} finally { Pop-Location }
