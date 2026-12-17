; Xuemint Studio installer additions.
;
; The assisted installer already offers the install directory page
; (allowToChangeInstallationDirectory). This adds a second choices page after it: where the
; person's films (projects) are kept. The choice is written to the same file the app reads at
; launch (%APPDATA%\Xuemint Studio\workspace-root.txt, UTF-16 with BOM) so the first launch
; does not need to ask again. When the installer runs for an update or silently, nothing is
; written and an existing choice is left alone.

; These includes are idempotent (each has an include guard). They are needed here because this
; file is spliced in before electron-builder's own installer.nsi, which includes them later.
!include "LogicLib.nsh"
!include "nsDialogs.nsh"
!include "MUI2.nsh"

!ifndef BUILD_UNINSTALLER

  Var ProjectsRootDefault
  Var ProjectsRootChosen
  Var ProjectsRootInput
  Var ProjectsBrowse
  Var ProjectsRootWrite
  Var ProjectsRootFile

  ; The page and its functions live inside this macro so they are compiled where
  ; electron-builder inserts the page (inside the installer body), not in the script
  ; header. The header can be compiled before electron-builder registers the plugin
  ; directory that holds StdUtils, which ${isUpdated} needs.
  !macro customPageAfterChangeDir
  Page custom projectsPageCreate projectsPageLeave

  Function projectsPageCreate
    ; Updates run the installer unattended and must keep the remembered folder untouched.
    ${If} ${isUpdated}
      Abort
    ${EndIf}

    ; Silent installs never show pages; leave the remembered folder to the app's first launch.
    ${If} ${Silent}
      Abort
    ${EndIf}

    ; The Videos folder can be moved (OneDrive, another drive), so ask Windows where it is.
    ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders" "My Video"
    ${If} $R0 == ""
      ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\Shell Folders" "My Video"
    ${EndIf}
    ${If} $R0 != ""
      ExpandEnvStrings $R0 $R0
      StrCpy $ProjectsRootDefault "$R0\Xuemint"
    ${Else}
      StrCpy $ProjectsRootDefault "$PROFILE\Videos\Xuemint"
    ${EndIf}
    StrCpy $ProjectsRootChosen $ProjectsRootDefault
    StrCpy $ProjectsRootWrite "0"
    StrCpy $ProjectsRootFile "$APPDATA\Xuemint Studio\workspace-root.txt"

    !insertmacro MUI_HEADER_TEXT "Projects folder" "Where should Xuemint Studio keep your films?"

    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}

    ${NSD_CreateLabel} 0 0 100% 26u "Each film gets its own folder inside this projects folder: its media, edits, renders and motion workspace stay together. You can change this later in Settings."
    Pop $0

    ${NSD_CreateLabel} 0 34u 100% 10u "Projects folder:"
    Pop $0

    ${NSD_CreateText} 0 46u 74% 12u "$ProjectsRootChosen"
    Pop $ProjectsRootInput

    ${NSD_CreateButton} 76% 45u 24% 14u "Browse..."
    Pop $ProjectsBrowse
    ${NSD_OnClick} $ProjectsBrowse projectsBrowse

    nsDialogs::Show
  FunctionEnd

  Function projectsBrowse
    ${NSD_GetText} $ProjectsRootInput $R0
    ${If} $R0 == ""
      StrCpy $R0 $ProjectsRootDefault
    ${EndIf}
    nsDialogs::SelectFolderDialog "Choose the projects folder" "$R0"
    Pop $R0
    ${If} $R0 != "error"
      ${NSD_SetText} $ProjectsRootInput $R0
    ${EndIf}
  FunctionEnd

  Function projectsPageLeave
    ${NSD_GetText} $ProjectsRootInput $ProjectsRootChosen
    ${If} $ProjectsRootChosen == ""
      StrCpy $ProjectsRootChosen $ProjectsRootDefault
    ${EndIf}
    ; Create the folder now so the page can fail visibly before installing rather than later.
    CreateDirectory "$ProjectsRootChosen"
    ${IfNot} ${FileExists} "$ProjectsRootChosen\*.*"
      MessageBox MB_ICONEXCLAMATION|MB_OK "Could not create the projects folder:$\r$\n$ProjectsRootChosen$\r$\n$\r$\nChoose another folder or make sure you can write there."
      Abort
    ${EndIf}

    ; Only record the choice when there is no remembered folder yet, or the person changed it.
    ; A reinstall with an unchanged default keeps whatever was saved before.
    ${If} $ProjectsRootChosen != $ProjectsRootDefault
      StrCpy $ProjectsRootWrite "1"
    ${ElseIfNot} ${FileExists} "$ProjectsRootFile"
      StrCpy $ProjectsRootWrite "1"
    ${EndIf}
  FunctionEnd
  !macroend

  !macro customInstall
    ${IfNot} ${isUpdated}
      ${If} $ProjectsRootWrite == "1"
        CreateDirectory "$APPDATA\Xuemint Studio"
        ClearErrors
        FileOpen $R1 "$ProjectsRootFile" w
        ${IfNot} ${Errors}
          FileWriteUTF16LE /BOM $R1 "$ProjectsRootChosen$\r$\n"
          FileClose $R1
        ${EndIf}
      ${EndIf}
    ${EndIf}
  !macroend

!endif
