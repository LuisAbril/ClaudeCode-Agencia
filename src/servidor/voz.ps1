# Lee en alto cada voz-NN.txt (UTF-8) de la carpeta y deja al lado su voz-NN.wav. Sale con 3 si no hay voz en espanol.
param([Parameter(Mandatory)][string]$Carpeta)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$voz = New-Object System.Speech.Synthesis.SpeechSynthesizer
$elegida = $voz.GetInstalledVoices() |
  Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq 'es' } |
  Sort-Object { $_.VoiceInfo.Culture.Name -ne 'es-ES' } | Select-Object -First 1
if (-not $elegida) { exit 3 }
$voz.SelectVoice($elegida.VoiceInfo.Name)
foreach ($texto in Get-ChildItem -LiteralPath $Carpeta -Filter 'voz-*.txt') {
  $voz.SetOutputToWaveFile([IO.Path]::ChangeExtension($texto.FullName, '.wav'))
  $voz.Speak([IO.File]::ReadAllText($texto.FullName, [Text.Encoding]::UTF8)) # texto corriente, nunca SSML
}
$voz.Dispose()
