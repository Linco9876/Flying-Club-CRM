param(
  [Parameter(Mandatory)]
  [ValidatePattern("^[a-z0-9]{20}$")]
  [string]$ProjectRef,
  [Parameter(Mandatory)]
  [ValidateSet("test", "live")]
  [string]$Mode,
  [string]$EnvPath = ".\stripe-secrets.env"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $EnvPath -PathType Leaf)) {
  throw "Missing $EnvPath. Copy stripe-secrets.env.example to stripe-secrets.env first."
}

$EnvPath = (Resolve-Path -LiteralPath $EnvPath).Path
$lines = [IO.File]::ReadAllLines($EnvPath)
$values = @{}
foreach ($line in $lines) {
  $trimmed = $line.Trim()
  if (-not $trimmed -or $trimmed.StartsWith("#") -or -not $trimmed.Contains("=")) { continue }
  $name, $value = $trimmed.Split("=", 2)
  $values[$name.Trim()] = $value.Trim()
}

$mode = $Mode.ToLowerInvariant()
$prefix = "STRIPE_$($mode.ToUpperInvariant())"
$secretName = "${prefix}_SECRET_KEY"
$publishableName = "${prefix}_PUBLISHABLE_KEY"
$clientIdName = "${prefix}_CONNECT_CLIENT_ID"
$webhookName = "${prefix}_WEBHOOK_SECRET"
$requiredPrefixes = @{
  $secretName = "sk_${mode}_"
  $publishableName = "pk_${mode}_"
  $clientIdName = "ca_"
}

foreach ($name in $requiredPrefixes.Keys) {
  $value = [string]$values[$name]
  if (-not $value.StartsWith($requiredPrefixes[$name]) -or $value -like "*replace_me*") {
    throw "$name must contain a Stripe Connect platform value starting with $($requiredPrefixes[$name])."
  }
}

$webhookSecret = [string]$values[$webhookName]
$createWebhook = -not $webhookSecret -or $webhookSecret -like "*replace_me*"
if (-not $createWebhook -and -not $webhookSecret.StartsWith("whsec_")) {
  throw "$webhookName must contain the signing secret for this project's connected-account webhook."
}

supabase secrets list --project-ref $ProjectRef --output json | Out-Null
if ($LASTEXITCODE -ne 0) {
  throw "Could not access Edge Function secrets for the specified Supabase project."
}

if ($createWebhook) {
  $webhookUrl = "https://$ProjectRef.supabase.co/functions/v1/trial-voucher-stripe-webhook"
  $events = @(
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
    "checkout.session.async_payment_failed",
    "checkout.session.expired",
    "payment_intent.succeeded",
    "payment_intent.payment_failed",
    "refund.created",
    "refund.updated",
    "refund.failed",
    "charge.dispute.created",
    "charge.dispute.updated",
    "charge.dispute.closed",
    "charge.dispute.funds_withdrawn",
    "charge.dispute.funds_reinstated"
  )
  $formPairs = @(
    "url=$([Uri]::EscapeDataString($webhookUrl))",
    "connect=true",
    "description=$([Uri]::EscapeDataString("Flying Club CRM $mode connected-account webhook ($ProjectRef)"))"
  )
  $formPairs += $events | ForEach-Object { "enabled_events%5B%5D=$_" }
  $basic = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("$($values[$secretName]):"))
  $response = Invoke-RestMethod `
    -Method Post `
    -Uri "https://api.stripe.com/v1/webhook_endpoints" `
    -Headers @{ Authorization = "Basic $basic" } `
    -ContentType "application/x-www-form-urlencoded" `
    -Body ($formPairs -join "&")

  if (-not $response.secret -or -not $response.secret.StartsWith("whsec_")) {
    throw "Stripe created a webhook without returning a signing secret. Check the new endpoint in Stripe before retrying."
  }

  $values[$webhookName] = $response.secret
  $webhookLine = "$webhookName=$($response.secret)"
  $updatedLines = @($lines | Where-Object { $_ -notmatch "^\s*$webhookName\s*=" })
  $updatedLines += $webhookLine
  [IO.File]::WriteAllLines($EnvPath, [string[]]$updatedLines)
  Write-Host "Created the Stripe $mode connected-account webhook and saved its signing secret locally."
}

$supabaseEnvPath = [IO.Path]::GetTempFileName()
try {
  $secretLines = @($secretName, $publishableName, $clientIdName, $webhookName) |
    ForEach-Object { "$_=$($values[$_])" }
  [IO.File]::WriteAllLines($supabaseEnvPath, [string[]]$secretLines)
  supabase secrets set --project-ref $ProjectRef --env-file $supabaseEnvPath
  if ($LASTEXITCODE -ne 0) {
    throw "Supabase could not save Stripe $mode secrets. Retry with the same local env file."
  }
} finally {
  Remove-Item -LiteralPath $supabaseEnvPath -Force
}

Write-Host "Stripe $mode secrets saved in the selected Supabase project."
