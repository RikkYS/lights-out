; Lights Out installer ("Clear and honest"):
;   1. one dark confirm page: what it does, two choices, Install
;   2. a dark installing page
;   3. a dark "All set" page that can open the app
; electron-builder includes this file by itself (build/installer.nsh).

; Always install for the current user, so the "who should this app be
; installed for" page never shows and no admin rights are needed.
!macro customInstallmode
  StrCpy $isForceCurrentInstall "1"
!macroend

!include FileFunc.nsh ; ${DirState}, ${GetFileName}; included once even if electron-builder has it too

; ---- The app's own files ------------------------------------------------------
; Everything electron-builder puts in the install folder, top level only.
; test/installer-folder.test.js checks this list against a real build.
!macro loAppEntries M
  !insertmacro ${M} "${APP_EXECUTABLE_FILENAME}"
  !insertmacro ${M} "${UNINSTALL_FILENAME}"
  !insertmacro ${M} "LICENSE.electron.txt"
  !insertmacro ${M} "LICENSES.chromium.html"
  !insertmacro ${M} "chrome_100_percent.pak"
  !insertmacro ${M} "chrome_200_percent.pak"
  !insertmacro ${M} "resources.pak"
  !insertmacro ${M} "d3dcompiler_47.dll"
  !insertmacro ${M} "dxcompiler.dll"
  !insertmacro ${M} "dxil.dll"
  !insertmacro ${M} "electron_wer.dll"
  !insertmacro ${M} "ffmpeg.dll"
  !insertmacro ${M} "libEGL.dll"
  !insertmacro ${M} "libGLESv2.dll"
  !insertmacro ${M} "vk_swiftshader.dll"
  !insertmacro ${M} "vulkan-1.dll"
  !insertmacro ${M} "vk_swiftshader_icd.json"
  !insertmacro ${M} "icudtl.dat"
  !insertmacro ${M} "snapshot_blob.bin"
  !insertmacro ${M} "v8_context_snapshot.bin"
  !insertmacro ${M} "locales"
  !insertmacro ${M} "resources"
!macroend

!macro loMatchEntry NAME
  ${If} $R8 == "${NAME}"
    StrCpy $R9 1
  ${EndIf}
!macroend

; OUT = 1 if DIR is missing, empty, or is an install of the app: it holds only the
; app's own files AND the app or its uninstaller (so a user's own folder that just
; happens to be called "resources" or "locales" never counts); else 0.
; OUT must not be $R7, $R8 or $R9.
!macro loFolderIsOurs DIR OUT
  Push $R7
  Push $R8
  Push $R9
  StrCpy ${OUT} 1
  ${DirState} "${DIR}" $R9
  ${If} $R9 == 1
  ${AndIfNot} ${FileExists} "${DIR}\${APP_EXECUTABLE_FILENAME}"
  ${AndIfNot} ${FileExists} "${DIR}\${UNINSTALL_FILENAME}"
    StrCpy ${OUT} 0
  ${EndIf}
  ClearErrors
  FindFirst $R7 $R8 "${DIR}\*"
  ${DoUntil} ${Errors}
    ${If} $R8 != "."
    ${AndIf} $R8 != ".."
    ${AndIf} $R8 != ""
      StrCpy $R9 0
      !insertmacro loAppEntries loMatchEntry
      ${If} $R9 == 0
        StrCpy ${OUT} 0
      ${EndIf}
    ${EndIf}
    ClearErrors
    FindNext $R7 $R8
  ${Loop}
  ${If} $R7 != ""
    FindClose $R7
  ${EndIf}
  Pop $R9
  Pop $R8
  Pop $R7
!macroend

!macro loRemoveEntry NAME
  Delete "$INSTDIR\${NAME}"
  RMDir /r "$INSTDIR\${NAME}"
!macroend

; Uninstall (also run on every update): remove only the app's own files, then the
; folder only if it is empty, never the whole folder with whatever else is in it.
!macro customRemoveFiles
  SetOutPath $TEMP
  !insertmacro loAppEntries loRemoveEntry
  RMDir "$INSTDIR"
!macroend

!ifndef BUILD_UNINSTALLER

!define LO_BG "0F1430"
!define LO_TEXT "E2E4EA"
!define LO_MUTED "A3A7B5"
!define LO_SOFT "8E93A3"
!define LO_ACCENT "F3EBD3"

!macro loHide ID
  GetDlgItem $0 $HWNDPARENT ${ID}
  ShowWindow $0 ${SW_HIDE}
!macroend

!macro loDarkButton ID
  GetDlgItem $0 $HWNDPARENT ${ID}
  System::Call 'uxtheme::SetWindowTheme(p r0, w "DarkMode_Explorer", p 0)'
  SetCtlColors $0 "" ${LO_BG}
!macroend

!macro loFont HWND FONT
  SendMessage ${HWND} ${WM_SETFONT} ${FONT} 1
!macroend

; A label; SetCtlColors colours are fixed at compile time, hence a macro.
!macro loLabel X Y W H TEXT COLOUR FONT OUT
  ${NSD_CreateLabel} ${X} ${Y} ${W} ${H} "${TEXT}"
  Pop ${OUT}
  SetCtlColors ${OUT} ${COLOUR} transparent
  SendMessage ${OUT} ${WM_SETFONT} ${FONT} 1
!macroend

; The install folder for a folder the user picked ($0, no trailing "\").
; Leaves the folder in $0, or "" when it refuses. test/installer-folder.test.js runs it.
; The uninstaller (also run on every update) deletes the whole install folder,
; so never install straight into a folder that holds anything else:
; use the chosen folder only if it is named "Lights Out" AND is new, empty or an
; earlier install; otherwise make a "Lights Out" folder inside it.
!macro loPickFolder
  ${GetFileName} $0 $1
  ${If} $1 == "${APP_FILENAME}"
    !insertmacro loFolderIsOurs $0 $2
    ${If} $2 == 0
      StrCpy $0 "$0\${APP_FILENAME}"
    ${EndIf}
  ${Else}
    StrCpy $0 "$0\${APP_FILENAME}"
  ${EndIf}
  ; Even that folder may already exist with other files in it: refuse.
  !insertmacro loFolderIsOurs $0 $2
  ${If} $2 == 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "$0 already has other files in it.$\r$\n$\r$\nPick a different folder. Lights Out needs a folder of its own." /SD IDOK
    StrCpy $0 ""
  ${EndIf}
!macroend

!macro customInit
  StrCpy $loDesktop 1
  StrCpy $loStartup 0
  ; Updating first runs the OLD uninstaller, and 1.0.0's deletes its whole install
  ; folder. If an earlier install sits in a folder with other files in it, stop
  ; here, before anything is removed.
  ReadRegStr $R0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $R0 != ""
    !insertmacro loFolderIsOurs $R0 $R1
    ${If} $R1 == 0
      MessageBox MB_OK|MB_ICONSTOP "Lights Out is installed in:$\r$\n$R0$\r$\n$\r$\nThat folder also has other files in it. Updating would remove the whole folder, so the installer will stop here.$\r$\n$\r$\nMove your own files out of that folder, then run this installer again." /SD IDOK
      Quit
    ${EndIf}
  ${EndIf}
!macroend

; Inserted just before the installing page: the confirm page lives here, after
; the install folder has been chosen for the current user, so "Change location"
; is not overwritten.
!macro customPageAfterChangeDir
  !include nsDialogs.nsh
  !include FileFunc.nsh

  Var loDesktop
  Var loStartup
  Var loDlg
  Var loCbDesk
  Var loCbStart
  Var loCbOpen
  Var loPath
  Var loFontTitle
  Var loFontBig
  Var loFontBody
  Var loFontSmall

  ; Dark window, title bar and buttons; the light header and footer are hidden.
  Function loDarkFrame
    ${If} $loFontTitle == ""
      CreateFont $loFontTitle "Georgia" 22 400
      CreateFont $loFontBig "Georgia" 16 400
      CreateFont $loFontBody "Segoe UI" 9 400
      CreateFont $loFontSmall "Segoe UI" 8 400
    ${EndIf}
    SetCtlColors $HWNDPARENT "" ${LO_BG}
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)'
    !insertmacro loHide 1028
    !insertmacro loHide 1256
    !insertmacro loHide 1034
    !insertmacro loHide 1035
    !insertmacro loHide 1036
    !insertmacro loHide 1037
    !insertmacro loHide 1038
    !insertmacro loHide 1039
    !insertmacro loHide 1045
    !insertmacro loHide 1046
    !insertmacro loDarkButton 1
    !insertmacro loDarkButton 2
    !insertmacro loDarkButton 3
    !insertmacro loHide 3
    System::Call 'user32::InvalidateRect(p $HWNDPARENT, p 0, i 1)'
  FunctionEnd

  ; Stretches the page ($loDlg) over the whole window above the buttons.
  Function loFit
    System::Call '*(i,i,i,i) p .r1'
    System::Call 'user32::GetClientRect(p $HWNDPARENT, p r1)'
    System::Call '*$1(i, i, i .r2, i)'
    GetDlgItem $4 $HWNDPARENT 1
    System::Call 'user32::GetWindowRect(p r4, p r1)'
    System::Call 'user32::ScreenToClient(p $HWNDPARENT, p r1)'
    System::Call '*$1(i, i .r3)'
    System::Free $1
    IntOp $3 $3 - 12
    System::Call 'user32::SetWindowPos(p $loDlg, p 0, i 0, i 0, i r2, i r3, i 0x14)'
    SetCtlColors $loDlg "" ${LO_BG}
  FunctionEnd

  Function loSetNext
    Pop $1
    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 ${WM_SETTEXT} 0 "STR:$1"
  FunctionEnd

  ; The app icon, straight from the installer's own icon.
  Function loIcon
    Pop $5 ; y
    Pop $4 ; x
    System::Call 'kernel32::GetModuleHandle(p 0) p .r0'
    System::Call 'user32::LoadImage(p r0, i 103, i 1, i 64, i 64, i 0) p .r1'
    System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "", i 0x50000203, i r4, i r5, i 64, i 64, p $loDlg, p 0, p 0, p 0) p .r2'
    SendMessage $2 0x172 1 $1
    SetCtlColors $2 "" ${LO_BG}
  FunctionEnd


  ; A dark tick box with its words as a separate, clickable label (themed tick
  ; boxes ignore text colours).
  Function loOption ; x y text checked -> box hwnd on stack
    Pop $9 ; checked
    Pop $7 ; text
    Pop $4 ; y
    Pop $3 ; x
    ${NSD_CreateCheckbox} $3 $4 16 16 ""
    Pop $1
    System::Call 'uxtheme::SetWindowTheme(p r1, w "DarkMode_Explorer", p 0)'
    SetCtlColors $1 "" ${LO_BG}
    ${If} $9 == 1
      ${NSD_Check} $1
    ${EndIf}
    IntOp $3 $3 + 24
    IntOp $4 $4 - 1
    ${NSD_CreateLabel} $3 $4 300 18 $7
    Pop $0
    ${NSD_AddStyle} $0 ${SS_NOTIFY}
    SetCtlColors $0 ${LO_TEXT} transparent
    !insertmacro loFont $0 $loFontBody
    nsDialogs::SetUserData $0 $1
    ${NSD_OnClick} $0 loToggle
    Push $1
  FunctionEnd

  Function loToggle
    Pop $0
    nsDialogs::GetUserData $0
    Pop $1
    ${NSD_GetState} $1 $2
    ${If} $2 == ${BST_CHECKED}
      ${NSD_Uncheck} $1
    ${Else}
      ${NSD_Check} $1
    ${EndIf}
  FunctionEnd

  ; ---- 1. Confirm ----
  Page custom loConfirmShow loConfirmLeave

  Function loConfirmShow
    nsDialogs::Create 1018
    Pop $loDlg
    ${If} $loDlg == error
      Abort
    ${EndIf}
    Call loDarkFrame
    Call loFit

    Push 26
    Push 22
    Call loIcon

    !insertmacro loLabel 104 26 360 34 "Lights Out" ${LO_ACCENT} $loFontTitle $0

    !insertmacro loLabel 105 64 360 18 "A calm timer that puts your PC to sleep." ${LO_MUTED} $loFontBody $0

    !insertmacro loLabel 28 112 16 18 "${U+2713}" ${LO_ACCENT} $loFontBody $0
    !insertmacro loLabel 50 112 400 18 "Installs for you only, no admin needed" ${LO_TEXT} $loFontBody $0

    !insertmacro loLabel 28 136 16 18 "${U+2713}" ${LO_ACCENT} $loFontBody $0
    !insertmacro loLabel 50 136 400 18 "Adds Lights Out to your Start menu" ${LO_TEXT} $loFontBody $0

    Push 27
    Push 184
    Push "Desktop shortcut"
    Push $loDesktop
    Call loOption
    Pop $loCbDesk

    Push 27
    Push 212
    Push "Start with Windows"
    Push $loStartup
    Call loOption
    Pop $loCbStart

    !insertmacro loLabel 51 230 400 16 "Opens quietly in the tray when you sign in." ${LO_SOFT} $loFontSmall $0

    !insertmacro loLabel 28 280 330 16 "Installs to $INSTDIR" ${LO_SOFT} $loFontSmall $loPath
    ${NSD_AddStyle} $loPath 0x8000 ; SS_PATHELLIPSIS

    ${NSD_CreateLink} 368 279 102 18 "Change location"
    Pop $0
    SetCtlColors $0 ${LO_ACCENT} ${LO_BG}
    !insertmacro loFont $0 $loFontSmall
    ${NSD_AddStyle} $0 ${SS_RIGHT}
    ${NSD_OnClick} $0 loChange

    Push "Install"
    Call loSetNext
    nsDialogs::Show
  FunctionEnd

  Function loChange
    Pop $0
    nsDialogs::SelectFolderDialog "Choose where to install Lights Out" "$INSTDIR"
    Pop $0
    ${If} $0 == error
    ${OrIf} $0 == ""
      Return
    ${EndIf}
    StrCpy $2 $0 1 -1
    ${If} $2 == "\"
      StrCpy $0 $0 -1
    ${EndIf}
    !insertmacro loPickFolder
    ${If} $0 == ""
      Return
    ${EndIf}
    StrCpy $INSTDIR $0
    ${NSD_SetText} $loPath "Installs to $INSTDIR"
  FunctionEnd

  Function loConfirmLeave
    ${NSD_GetState} $loCbDesk $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $loDesktop 1
    ${Else}
      StrCpy $loDesktop 0
    ${EndIf}
    ${NSD_GetState} $loCbStart $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $loStartup 1
    ${Else}
      StrCpy $loStartup 0
    ${EndIf}
  FunctionEnd

  ; ---- 2. Installing (the standard page, restyled) ----
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW loInstShow
  Function loInstShow
    Call loDarkFrame
    FindWindow $loDlg "#32770" "" $HWNDPARENT
    Call loFit
    ; Progress repaints (solid colours only here) must not paint over its icon and words.
    System::Call 'user32::GetWindowLong(p $loDlg, i -16) i .r0'
    IntOp $0 $0 | 0x02000000
    System::Call 'user32::SetWindowLong(p $loDlg, i -16, i r0)'

    Push 216
    Push 58
    Call loIcon

    System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "Installing Lights Out${U+2026}", i 0x50000001, i 0, i 140, i 497, i 30, p $loDlg, p 0, p 0, p 0) p .r1'
    SetCtlColors $1 ${LO_TEXT} ${LO_BG}
    !insertmacro loFont $1 $loFontBig

    GetDlgItem $0 $loDlg 1006
    ${NSD_AddStyle} $0 ${SS_CENTER}
    SetCtlColors $0 ${LO_SOFT} ${LO_BG}
    !insertmacro loFont $0 $loFontSmall
    System::Call 'user32::SetWindowPos(p r0, p 0, i 40, i 178, i 417, i 16, i 0x14)'

    GetDlgItem $0 $loDlg 1004
    System::Call 'uxtheme::SetWindowTheme(p r0, w "", w "")'
    System::Call 'user32::SetWindowLong(p r0, i -20, i 0)'
    SendMessage $0 0x409 0 0x00D3EBF3 ; bar colour #F3EBD3
    SendMessage $0 0x2001 0 0x004A2823 ; track colour #23284A
    System::Call 'user32::SetWindowPos(p r0, p 0, i 118, i 208, i 260, i 6, i 0x34)'

    ; Nothing to press while copying.
    !insertmacro loHide 1
    !insertmacro loHide 2

    GetDlgItem $0 $loDlg 1016
    ShowWindow $0 ${SW_HIDE}
    GetDlgItem $0 $loDlg 1027
    ShowWindow $0 ${SW_HIDE}
  FunctionEnd
!macroend

!macro customInstall
  ${If} $loDesktop != 1
    Delete "$newDesktopLink"
  ${EndIf}
  ${If} $loStartup == 1
    ; The app reads this once on its first start and turns Start with Windows on.
    ReadEnvStr $0 APPDATA
    CreateDirectory "$0\${PRODUCT_NAME}"
    FileOpen $1 "$0\${PRODUCT_NAME}\install-options.json" w
    FileWrite $1 '{"startWithWindows":true}'
    FileClose $1
  ${EndIf}
  SetAutoClose true
!macroend

; ---- 3. All set ----
!macro customFinishPage
  Page custom loDoneShow loDoneLeave

  Function loDoneShow
    nsDialogs::Create 1018
    Pop $loDlg
    ${If} $loDlg == error
      Abort
    ${EndIf}
    Call loDarkFrame
    Call loFit

    Push 216
    Push 38
    Call loIcon

    !insertmacro loLabel 0 116 497 36 "All set" ${LO_ACCENT} $loFontTitle $0
    ${NSD_AddStyle} $0 ${SS_CENTER}

    !insertmacro loLabel 40 160 417 40 "Lights Out lives in your tray by the clock.$\r$\nIt will open now so you can set your first timer." ${LO_MUTED} $loFontBody $0
    ${NSD_AddStyle} $0 ${SS_CENTER}

    Push 192
    Push 226
    Push "Open Lights Out"
    Push 1
    Call loOption
    Pop $loCbOpen

    ; Finish takes the corner where Cancel was.
    GetDlgItem $0 $HWNDPARENT 2
    System::Call '*(i,i,i,i) p .r1'
    System::Call 'user32::GetWindowRect(p r0, p r1)'
    System::Call 'user32::ScreenToClient(p $HWNDPARENT, p r1)'
    System::Call '*$1(i .r2, i .r3)'
    System::Free $1
    ShowWindow $0 ${SW_HIDE}
    GetDlgItem $0 $HWNDPARENT 1
    System::Call 'user32::SetWindowPos(p r0, p 0, i r2, i r3, i 0, i 0, i 0x15)'
    ShowWindow $0 ${SW_SHOW}
    Push "Finish"
    Call loSetNext
    nsDialogs::Show
  FunctionEnd

  Function loDoneLeave
    ${NSD_GetState} $loCbOpen $0
    ${If} $0 == ${BST_CHECKED}
      ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
    ${EndIf}
  FunctionEnd
!macroend

!endif
