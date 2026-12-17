import {execFile} from "node:child_process";
import path from "node:path";
import {promisify} from "node:util";

// Installation records and command discovery only. Never launch a discovered program.
const probe=String.raw`
$ErrorActionPreference='Stop'
$keys='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
$records=Get-ItemProperty -Path $keys -ErrorAction SilentlyContinue
$items=@(
  @('OpenCode','^OpenCode( |$)','opencode.exe'),
  @('Open Design','^Open Design( |$)',''),
  @('Antigravity','^Antigravity( |$)','agy.exe'),
  @('Claude Code','^Claude( Desktop)?$','claude.exe'),
  @('Kimi Code','^Kimi( Code)?$','kimi.exe'),
  @('WorkBuddy','^WorkBuddy( AI)?( |$)','workbuddy.exe')
)
foreach($entry in $items){
  $status='missing'
  if($entry[2] -and (Get-Command -Name $entry[2] -CommandType Application -ErrorAction SilentlyContinue)){
    $status='command'
  } else {
    foreach($rec in $records){
      if($rec.DisplayName -notmatch $entry[1]){continue}
      $status='stale'
      $exe=([string]$rec.DisplayIcon -replace ',[-0-9]+$','').Trim([char]34)
      if($exe -match '^[A-Za-z]:\\.+\.exe$' -and (Test-Path -LiteralPath $exe -PathType Leaf)){
        $status='desktop'
        break
      }
    }
  }
  [Console]::WriteLine($entry[0]+'='+$status)
}
`;

export async function clientInventory() {
  const sys=path.join(process.env.SystemRoot||"C:\\Windows","System32");
  const power=path.join(sys,"WindowsPowerShell/v1.0");
  const {stdout}=await promisify(execFile)(path.join(power,"powershell.exe"),
    ["-NoProfile","-NonInteractive","-Command",probe],
    {windowsHide:true,timeout:12000,env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,
      PSModulePath:path.join(power,"Modules"),USERPROFILE:process.env.USERPROFILE,
      LOCALAPPDATA:process.env.LOCALAPPDATA,APPDATA:process.env.APPDATA}});
  return Object.fromEntries(stdout.trim().split(/\r?\n/).map(line=>line.split("=")));
}
