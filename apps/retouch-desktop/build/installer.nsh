; Ultimate Retoucher's additions to electron-builder's Windows installer. electron-builder includes build/installer.nsh
; by itself.
;
; Why: the separate Heal app installs into "%LOCALAPPDATA%\Programs\Ultimate Retoucher\Heal", inside this app's own
; install folder. electron-builder's uninstaller deletes its whole install folder, and an update first runs the old
; version's uninstaller, so both would delete Heal. Here the uninstaller removes only what this app installed, and
; closing a running app stops only this app's own programs, never a running Heal.

; Every item this app puts in its install folder: what release/win-unpacked holds, plus the uninstaller.
; scripts/uninstall-list.cjs stops a Windows build when this list and the packaged app differ.
!macro customRemoveFiles
  ; Step out of the install folder, so it can be removed at the end.
  SetOutPath $TEMP
  RMDir /r "$INSTDIR\locales"
  RMDir /r "$INSTDIR\resources"
  Delete "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  Delete "$INSTDIR\${UNINSTALL_FILENAME}"
  Delete "$INSTDIR\LICENSE.electron.txt"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\chrome_100_percent.pak"
  Delete "$INSTDIR\chrome_200_percent.pak"
  Delete "$INSTDIR\d3dcompiler_47.dll"
  Delete "$INSTDIR\dxcompiler.dll"
  Delete "$INSTDIR\electron_wer.dll"
  Delete "$INSTDIR\ffmpeg.dll"
  Delete "$INSTDIR\icudtl.dat"
  Delete "$INSTDIR\resources.pak"
  Delete "$INSTDIR\snapshot_blob.bin"
  Delete "$INSTDIR\v8_context_snapshot.bin"
  Delete "$INSTDIR\version"
  Delete "$INSTDIR\vk_swiftshader.dll"
  Delete "$INSTDIR\vk_swiftshader_icd.json"
  Delete "$INSTDIR\vulkan-1.dll"
  ; Removed only when nothing else is left in it.
  RMDir "$INSTDIR"
!macroend

; Closing a running app: electron-builder's own check stops every program started from inside the install folder, a
; running Heal too. This one stops only Ultimate Retoucher itself (its .exe) and what runs from its resources folder (the
; engine). Otherwise it does what electron-builder's _CHECK_APP_RUNNING does (templates/nsis/include/
; allowOnlyOneInstallerInstance.nsh), with the same messages.
!include "getProcessInfo.nsh"
Var pid

!macro urFindOwnProcess _RETURN
  ; @(...) so that one running program counts as 1 (a single object has no Count in Windows PowerShell 5.1).
  ${if} $IsPowerShellAvailable == 0
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "if (@(Get-CimInstance -ClassName Win32_Process | ? {$$_.Path -and ($$_.Path -ieq '$INSTDIR\${APP_EXECUTABLE_FILENAME}' -or $$_.Path.StartsWith('$INSTDIR\resources\', 'CurrentCultureIgnoreCase'))}).Count -gt 0) { exit 0 } else { exit 1 }"`
    Pop ${_RETURN}
  ${else}
    ; Without PowerShell: by the exact program name, as electron-builder does.
    nsExec::Exec `"$CmdPath" /C tasklist /FI "USERNAME eq %USERNAME%" /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
    Pop ${_RETURN}
  ${endIf}
!macroend

!macro urStopOwnProcess _FORCE
  Push $0
  ${if} ${_FORCE} == 1
    ${if} $IsPowerShellAvailable == 0
      StrCpy $0 "-Force"
    ${else}
      StrCpy $0 "/F"
    ${endIf}
  ${else}
    StrCpy $0 ""
  ${endIf}
  ${if} $IsPowerShellAvailable == 0
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "Get-CimInstance -ClassName Win32_Process | ? {$$_.Path -and ($$_.Path -ieq '$INSTDIR\${APP_EXECUTABLE_FILENAME}' -or $$_.Path.StartsWith('$INSTDIR\resources\', 'CurrentCultureIgnoreCase'))} | % { Stop-Process -Id $$_.ProcessId $0 }"`
  ${else}
    nsExec::Exec `"$CmdPath" /C taskkill $0 /IM "${APP_EXECUTABLE_FILENAME}" /FI "PID ne $pid" /FI "USERNAME eq %USERNAME%"`
  ${endIf}
  ; nsExec's result, then the saved $0.
  Pop $0
  Pop $0
!macroend

!macro customCheckAppRunning
  !insertmacro IS_POWERSHELL_AVAILABLE
  ${GetProcessInfo} 0 $pid $1 $2 $3 $4
  ${if} $3 != "${APP_EXECUTABLE_FILENAME}"
    ${if} ${isUpdated}
      ; allow the app to exit without being stopped
      Sleep 300
    ${endIf}
    !insertmacro urFindOwnProcess $R0
    ${if} $R0 == 0
      ${if} ${isUpdated}
        Sleep 1000
        Goto ur_stop
      ${endIf}
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK ur_stop
      Quit

      ur_stop:
      DetailPrint "$(appClosing)"
      !insertmacro urStopOwnProcess 0
      ; so that its files are no longer in use
      Sleep 300
      StrCpy $R1 0

      ur_loop:
        IntOp $R1 $R1 + 1
        !insertmacro urFindOwnProcess $R0
        ${if} $R0 == 0
          Sleep 1000
          !insertmacro urStopOwnProcess 1
          !insertmacro urFindOwnProcess $R0
          ${if} $R0 == 0
            DetailPrint `Waiting for "${PRODUCT_NAME}" to close.`
            Sleep 2000
          ${else}
            Goto ur_done
          ${endIf}
        ${else}
          Goto ur_done
        ${endIf}
        ; probably running with other rights: the person closes it
        ${if} $R1 > 1
          MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY ur_loop
          Quit
        ${else}
          Goto ur_loop
        ${endIf}
      ur_done:
    ${endIf}
  ${endIf}
!macroend

; What this version's uninstaller does: 1 (0.4.1) keeps other folders, 2 (0.4.2) also leaves other programs running.
!define UR_UNINSTALLER_LEVEL 2

; An installed version with a lower level (0.4.0 recorded none) has an uninstaller that would delete or stop Heal: it is
; replaced by this version's before the update runs it.
!macro urReplaceOldUninstaller ROOT_KEY
  ReadRegStr $R8 ${ROOT_KEY} "${INSTALL_REGISTRY_KEY}" UninstallerLevel
  ${if} $R8 < ${UR_UNINSTALLER_LEVEL}
    ReadRegStr $R8 ${ROOT_KEY} "${UNINSTALL_REGISTRY_KEY}" UninstallString
    ${if} $R8 != ""
      Push $R8
      Call GetInQuotes
      Pop $R8
      ${if} ${FileExists} "$R8"
        ; A file that cannot be written (another user's install, say) is skipped without a question.
        SetOverwrite try
        File "/oname=$R8" "${UNINSTALLER_OUT_FILE}"
        SetOverwrite lastused
      ${endif}
    ${endif}
  ${endif}
!macroend

!macro customInit
  Push $R8
  !insertmacro urReplaceOldUninstaller HKEY_CURRENT_USER
  !insertmacro urReplaceOldUninstaller HKEY_LOCAL_MACHINE
  Pop $R8
  ClearErrors
!macroend

; Tells the next version's installer what this version's uninstaller does.
!macro customInstall
  WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" UninstallerLevel "${UR_UNINSTALLER_LEVEL}"
!macroend
