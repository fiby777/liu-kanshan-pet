param(
  [Parameter(Mandatory=$true)]
  [ValidateSet('Protect','Unprotect')]
  [string]$Mode
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$entropy = [System.Text.Encoding]::UTF8.GetBytes('liu-kanshan-stage23-v1')
$inputText = [Console]::In.ReadToEnd()

try {
  if ($Mode -eq 'Protect') {
    $plain = [System.Text.Encoding]::UTF8.GetBytes($inputText)
    $cipher = [System.Security.Cryptography.ProtectedData]::Protect(
      $plain,
      $entropy,
      [System.Security.Cryptography.DataProtectionScope]::CurrentUser
    )
    [Console]::Out.Write([Convert]::ToBase64String($cipher))
  } else {
    $cipher = [Convert]::FromBase64String($inputText.Trim())
    $plain = [System.Security.Cryptography.ProtectedData]::Unprotect(
      $cipher,
      $entropy,
      [System.Security.Cryptography.DataProtectionScope]::CurrentUser
    )
    [Console]::Out.Write([System.Text.Encoding]::UTF8.GetString($plain))
  }
} catch {
  [Console]::Error.Write($_.Exception.Message)
  exit 1
}
