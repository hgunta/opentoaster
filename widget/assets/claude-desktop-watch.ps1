# Prints a JSON line each time a Claude Desktop window starts or stops replying.
# Claude shows a "Stop response" button while it replies, the same signal the extension uses on claude.ai.
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$E = [Windows.Automation.AutomationElement]
$isButton = New-Object Windows.Automation.PropertyCondition($E::ControlTypeProperty, [Windows.Automation.ControlType]::Button)
$stop = New-Object Windows.Automation.AndCondition($isButton, (New-Object Windows.Automation.PropertyCondition($E::NameProperty, 'Stop response')))
$last = $null
while ($true) {
  $windows = @(foreach ($p in Get-Process claude | Where-Object MainWindowHandle -ne 0) {
    $w = $E::FromHandle($p.MainWindowHandle)
    if (-not $w) { continue }
    $busy = $null -ne $w.FindFirst([Windows.Automation.TreeScope]::Descendants, $stop)
    $title = ''
    if ($busy) {
      # The chat header is a button named "<chat title>, rename session".
      foreach ($b in $w.FindAll([Windows.Automation.TreeScope]::Descendants, $isButton)) {
        if ($b.Current.Name -like '*, rename session') { $title = $b.Current.Name -replace ', rename session$', ''; break }
      }
    }
    [ordered]@{ id = [string]$p.MainWindowHandle; busy = $busy; title = $title }
  })
  $line = ConvertTo-Json -Compress -Depth 3 -InputObject $windows
  if ($line -ne $last) {
    [Console]::Out.WriteLine($line)
    [Console]::Out.Flush()
    $last = $line
  }
  Start-Sleep -Seconds 1
}
