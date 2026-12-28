; Settings an older version kept inside its program folder disappear when this installer removes that version.
; Copy them to the data folder first (the server reads them there: server/utils/settingsFiles.js).
; A file already in the data folder is never overwritten.

!macro keepSettingsFile FOLDER NAME
  ${If} ${FileExists} "${FOLDER}\resources\app\server\${NAME}"
  ${AndIfNot} ${FileExists} "$APPDATA\hospital-reception-management-system\server\${NAME}"
    CreateDirectory "$APPDATA\hospital-reception-management-system\server"
    CopyFiles /SILENT "${FOLDER}\resources\app\server\${NAME}" "$APPDATA\hospital-reception-management-system\server\${NAME}"
  ${EndIf}
!macroend

!macro keepSettingsIn FOLDER
  !insertmacro keepSettingsFile "${FOLDER}" ".env"
  !insertmacro keepSettingsFile "${FOLDER}" "system-config.json"
!macroend

; Where an installed copy registered itself. The two ids are the two app ids releases have been built with:
; com.doonkhav.hrms.production and com.logicexer.hospitalreceptionmanagementsystem.
!macro keepSettingsRegistered ROOT KEY
  ReadRegStr $R7 ${ROOT} "Software\${KEY}" InstallLocation
  ${If} $R7 != ""
    !insertmacro keepSettingsIn "$R7"
  ${EndIf}
!macroend

!macro customInit
  SetShellVarContext current
  !insertmacro keepSettingsIn "$INSTDIR"
  !insertmacro keepSettingsRegistered HKCU "816e7eb6-8aff-5fda-a35a-ed3079946fb6"
  !insertmacro keepSettingsRegistered HKLM "816e7eb6-8aff-5fda-a35a-ed3079946fb6"
  !insertmacro keepSettingsRegistered HKCU "4bc29731-1564-5254-bdc1-205fc0da499a"
  !insertmacro keepSettingsRegistered HKLM "4bc29731-1564-5254-bdc1-205fc0da499a"
  ${If} $installMode == "all"
    SetShellVarContext all
  ${EndIf}
!macroend
