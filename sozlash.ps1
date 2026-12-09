$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
Write-Host ''
Write-Host '=== Telegram do''kon botini sozlash ===' -ForegroundColor Green
Write-Host ''

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host 'Node.js topilmadi. O''rnatamizmi? (internet kerak, bepul)' -ForegroundColor Yellow
  $a = Read-Host 'O''rnatish uchun Enter bosing (bekor qilish: n)'
  if ($a -eq 'n') { exit 1 }
  winget install OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
  Write-Host ''
  Write-Host 'Node.js o''rnatildi. Bu oynani yoping va sozlash.bat ni YANA BIR MARTA oching.' -ForegroundColor Yellow
  Read-Host 'Yopish uchun Enter'
  exit 0
}

if (Test-Path '.env') {
  Write-Host '.env fayli bor. Yangidan sozlash uchun avval uni o''chiring, yoki shunchaki botni ishga tushiring.' -ForegroundColor Yellow
} else {
  Write-Host '1) Telegramda @BotFather ni oching, /newbot deb yozing, nom va username bering.'
  Write-Host '2) BotFather bergan KALITni (123456:ABC...) shu yerga yopishtiring.'
  Write-Host '   Kalit parol kabi: hech kimga ko''rsatmang.'
  Write-Host ''
  $token = Read-Host 'Bot kaliti'
  if ($token -notmatch '^\d+:[A-Za-z0-9_-]{20,}$') { Write-Host 'Kalit noto''g''ri ko''rinadi. Qayta urinib ko''ring.' -ForegroundColor Red; Read-Host 'Enter'; exit 1 }
  $shop = Read-Host 'Do''kon nomi (masalan: Moda Andijon)'
  if (-not $shop) { $shop = 'Kiyim do''koni' }
  $phone = Read-Host 'Telefon raqamingiz (mijozlarga ko''rinadi, masalan +998901234567)'
  $lines = @("BOT_TOKEN=$token", "SHOP_NAME=$shop", "SHOP_PHONE=$phone", 'PAY_NOTE=To''lov va yetkazish tafsilotlarini operator siz bilan kelishadi.')
  [IO.File]::WriteAllLines((Join-Path $PSScriptRoot '.env'), $lines, (New-Object Text.UTF8Encoding $false))
  Write-Host ''
  Write-Host 'Saqlandi. Endi bot ishga tushadi.' -ForegroundColor Green
  Write-Host 'Bot yonganda shu oynada KOD chiqadi. Telegramda o''z botingizga "/admin KOD" deb yozing:' -ForegroundColor Green
  Write-Host 'shunda buyurtmalar sizga keladi.'
  Write-Host ''
}
& "$PSScriptRoot\ishga-tushirish.bat"
