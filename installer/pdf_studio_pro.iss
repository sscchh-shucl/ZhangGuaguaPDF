#define MyAppName "张瓜瓜PDF"
#define MyAppVersion "2.3.0"
#define MyAppPublisher "张瓜瓜PDF"
#define MyAppExeName "PDFStudioPro.exe"

[Setup]
AppId={{8F5E3A21-6B4C-4F92-9E14-7D2C51B90A63}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
UsePreviousGroup=no
AllowNoIcons=yes
; 兼容普通用户免 UAC 安装与管理员全机安装
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\..
OutputBaseFilename={#MyAppName}-安装包-{#MyAppVersion}-x64
SetupIconFile=assets\app.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName}
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
DisableProgramGroupPage=yes
CloseApplications=yes
RestartApplications=no
ChangesAssociations=yes

[Languages]
Name: "chinesesimp"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"

[Messages]
WelcomeLabel2=即将在你的电脑中安装 [name/ver]。%n%n本软件为 100% 本地离线运行的独立原生桌面 PDF 软件，集成专业 PDF 阅读与批注、高精度中文 OCR、高保真转 Word、智能骑缝章、防乱码中文水印、智能目录书签与表单识别功能。%n%n建议先关闭其他不必要的应用，然后点击「下一步」继续。

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式（推荐）"; GroupDescription: "附加快捷方式："
Name: "pdfopenwith"; Description: "将 {#MyAppName} 注册到 .pdf 文件的右键「打开方式」列表（推荐）"; GroupDescription: "文件集成："

[Files]
Source: "assets\app.ico"; DestDir: "{app}\_internal\assets"; DestName: "guagua.ico"; Flags: ignoreversion
Source: "dist\PDFStudioPro\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Registry]
; 注册为受支持的 PDF 应用（不强制抢占用户原默认阅读器，用户可在右键打开方式或系统设置中随时选用）
Root: HKA; Subkey: "Software\Classes\Applications\{#MyAppExeName}"; ValueType: string; ValueName: "FriendlyAppName"; ValueData: "{#MyAppName}"; Tasks: pdfopenwith; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\Classes\Applications\{#MyAppExeName}\DefaultIcon"; ValueType: string; ValueData: "{app}\{#MyAppExeName},0"; Tasks: pdfopenwith
Root: HKA; Subkey: "Software\Classes\Applications\{#MyAppExeName}\SupportedTypes"; ValueType: string; ValueName: ".pdf"; ValueData: ""; Tasks: pdfopenwith
Root: HKA; Subkey: "Software\Classes\Applications\{#MyAppExeName}\shell\open\command"; ValueType: string; ValueData: """{app}\{#MyAppExeName}"" ""%1"""; Tasks: pdfopenwith
Root: HKA; Subkey: "Software\Classes\PDFStudioPro.Document"; ValueType: string; ValueData: "PDF 文档"; Tasks: pdfopenwith; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\Classes\PDFStudioPro.Document\DefaultIcon"; ValueType: string; ValueData: "{app}\{#MyAppExeName},0"; Tasks: pdfopenwith
Root: HKA; Subkey: "Software\Classes\PDFStudioPro.Document\shell\open\command"; ValueType: string; ValueData: """{app}\{#MyAppExeName}"" ""%1"""; Tasks: pdfopenwith
Root: HKA; Subkey: "Software\Classes\.pdf\OpenWithProgids"; ValueType: string; ValueName: "PDFStudioPro.Document"; ValueData: ""; Tasks: pdfopenwith; Flags: uninsdeletevalue

[InstallDelete]
Type: files; Name: "{autodesktop}\张瓜瓜掌管PDF.lnk"
Type: files; Name: "{autoprograms}\张瓜瓜掌管PDF\张瓜瓜掌管PDF.lnk"
Type: files; Name: "{autoprograms}\张瓜瓜掌管PDF\卸载 张瓜瓜掌管PDF.lnk"
Type: dirifempty; Name: "{autoprograms}\张瓜瓜掌管PDF"
Type: files; Name: "{autodesktop}\PDF Studio Pro.lnk"
Type: files; Name: "{autoprograms}\PDF Studio Pro\PDF Studio Pro.lnk"
Type: files; Name: "{autoprograms}\PDF Studio Pro\卸载 PDF Studio Pro.lnk"
Type: dirifempty; Name: "{autoprograms}\PDF Studio Pro"

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\_internal\assets\guagua.ico"; AppUserModelID: "PDFStudioPro.Desktop.App.1"; Comment: "本地离线 PDF 阅读与办公工作台"
Name: "{group}\卸载 {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\_internal\assets\guagua.ico"; AppUserModelID: "PDFStudioPro.Desktop.App.1"; Tasks: desktopicon; Comment: "本地离线 PDF 阅读与办公工作台"

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "安装完成后立即启动 {#MyAppName}"; Flags: nowait postinstall skipifsilent

