#ifndef AppVersion
  #define AppVersion "0.41.0"
#endif
#ifndef SourceDir
  #define SourceDir "..\build\staging"
#endif
#ifndef OutputDir
  #define OutputDir "..\build\installer"
#endif
#ifndef OutputBaseFilename
  #define OutputBaseFilename "LiuKanshan-Setup-" + AppVersion + "-x64"
#endif

[Setup]
AppId={{9D3F0C9B-4C24-4E6B-9A8E-6A9D2A7F3B41}
AppName=LiuKanshan AI Pet
AppVersion={#AppVersion}
AppVerName=LiuKanshan AI Pet {#AppVersion}
AppPublisher=LiuKanshan
AppPublisherURL=https://www.zhihu.com
AppSupportURL=https://www.zhihu.com
DefaultDirName={localappdata}\Programs\LiuKanshan
DefaultGroupName=LiuKanshan AI Pet
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename={#OutputBaseFilename}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
SetupLogging=yes
UninstallDisplayName=LiuKanshan AI Pet
UninstallDisplayIcon={app}\app\runtime\node.exe
CloseApplications=no
RestartApplications=no
VersionInfoVersion={#AppVersion}
VersionInfoProductName=LiuKanshan AI Pet
VersionInfoDescription=LiuKanshan AI Pet Windows Installer
VersionInfoCompany=LiuKanshan
VersionInfoCopyright=Copyright (c) LiuKanshan

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional shortcuts:"; Flags: checkedonce
Name: "quicklaunchicon"; Description: "Do not create Quick Launch shortcut"; GroupDescription: "Additional shortcuts:"; Flags: unchecked

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "{#SourceDir}\README_INSTALL.md"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Start LiuKanshan"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\scripts\launcher.ps1"""; WorkingDir: "{app}"; Comment: "Start LiuKanshan AI Pet"
Name: "{group}\Stop LiuKanshan"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\scripts\stop.ps1"" -Quiet"; WorkingDir: "{app}"; Comment: "Stop LiuKanshan Agent Core"
Name: "{group}\Browser Extension and Install Notes"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\scripts\open-extension.ps1"""; WorkingDir: "{app}"; Comment: "Open the extension folder and browser extension page"
Name: "{group}\Diagnostics"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\scripts\diagnostics.ps1"""; WorkingDir: "{app}"; Comment: "Generate a local diagnostics report"
Name: "{group}\Read Me"; Filename: "{app}\README_INSTALL.md"; Comment: "Installation and usage instructions"
Name: "{group}\Uninstall LiuKanshan"; Filename: "{uninstallexe}"
Name: "{autodesktop}\LiuKanshan AI Pet"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\scripts\launcher.ps1"""; WorkingDir: "{app}"; Tasks: desktopicon
Name: "{userappdata}\Microsoft\Internet Explorer\Quick Launch\LiuKanshan AI Pet"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\scripts\launcher.ps1"""; WorkingDir: "{app}"; Tasks: quicklaunchicon

[Run]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\scripts\launcher.ps1"""; WorkingDir: "{app}"; Description: "Launch LiuKanshan AI Pet"; Flags: postinstall nowait skipifsilent
Filename: "{app}\README_INSTALL.md"; Description: "Open installation notes"; Flags: postinstall shellexec skipifsilent unchecked

[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\scripts\stop.ps1"" -Quiet"; WorkingDir: "{app}"; RunOnceId: "StopLiuKanshanAgentCore"; Flags: runhidden waituntilterminated

[Code]
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
  StopScript: String;
begin
  Result := '';
  StopScript := ExpandConstant('{app}\scripts\stop.ps1');
  if FileExists(StopScript) then
  begin
    Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
      '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + StopScript + '" -Quiet',
      '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  ResultCode: Integer;
  StopScript: String;
begin
  if CurUninstallStep = usUninstall then
  begin
    StopScript := ExpandConstant('{app}\scripts\stop.ps1');
    if FileExists(StopScript) then
    begin
      Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
        '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + StopScript + '" -Quiet',
        '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    end;
  end;
end;
