# Yakala's additions to electron-builder's one-click installer: electron-builder includes
# build/installer.nsh by itself (nsis.include defaults to it). Built-in NSIS commands and LogicLib
# only, so the installer and its uninstaller carry the same plug-ins as before.

!define YAKALA_RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define YAKALA_APPROVED_KEY "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"
!define YAKALA_PROTOCOL_KEY "Software\Classes\yakala"
!define YAKALA_UPDATER_DIR "$LOCALAPPDATA\yakala-updater"

# After the files are in place. electron-builder copies the installer to
# %LOCALAPPDATA%\yakala-updater\installer.exe for electron-updater, and no option turns that off.
# Yakala has no updater: the copy (about 220 MB) goes.
!macro customInstall
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  RMDir "${YAKALA_UPDATER_DIR}"
!macroend

# ${OUT} = 1 when the command line in ${CMD} starts a program inside $INSTDIR, quoted or not
# ("...\Yakala.exe" "%1" or ...\Yakala.exe --hidden), else 0. Changes ${CMD}.
!macro yakalaStartsInInstDir CMD OUT
  StrCpy ${OUT} ${CMD} 1
  ${If} ${OUT} == '"'
    StrCpy ${CMD} ${CMD} "" 1
  ${EndIf}
  StrLen ${OUT} "$INSTDIR\"
  StrCpy ${CMD} ${CMD} ${OUT}
  ${If} ${CMD} == "$INSTDIR\"
    StrCpy ${OUT} 1
  ${Else}
    StrCpy ${OUT} 0
  ${EndIf}
!macroend

# Before the files go. Yakala writes these itself while it runs, so electron-builder's uninstaller
# would leave them: the start-with-Windows values (named after the app id, an earlier build's after
# its own id) and the yakala:// handler. Not on an upgrade (--updated): the new version keeps them.
!macro customUnInstall
  ${IfNot} ${isUpdated}
    Push $R0
    Push $R1
    Push $R2
    Push $R3

    DeleteRegValue HKCU "${YAKALA_RUN_KEY}" "${APP_ID}"
    DeleteRegValue HKCU "${YAKALA_APPROVED_KEY}" "${APP_ID}"
    # Any other value that starts a program in this install folder.
    StrCpy $R0 0
    ${Do}
      ClearErrors
      EnumRegValue $R1 HKCU "${YAKALA_RUN_KEY}" $R0
      ${If} ${Errors}
        ${ExitDo}
      ${EndIf}
      ReadRegStr $R2 HKCU "${YAKALA_RUN_KEY}" $R1
      !insertmacro yakalaStartsInInstDir $R2 $R3
      # "" is the key's unnamed default value: never Yakala's.
      ${If} $R1 != ""
      ${AndIf} $R3 == 1
        ClearErrors
        DeleteRegValue HKCU "${YAKALA_RUN_KEY}" $R1
        ${If} ${Errors}
          # Not deleted: step over it.
          IntOp $R0 $R0 + 1
        ${Else}
          DeleteRegValue HKCU "${YAKALA_APPROVED_KEY}" $R1
        ${EndIf}
      ${Else}
        IntOp $R0 $R0 + 1
      ${EndIf}
    ${Loop}

    # yakala:// only while it opens this install (a development run may have taken it).
    ReadRegStr $R2 HKCU "${YAKALA_PROTOCOL_KEY}\shell\open\command" ""
    !insertmacro yakalaStartsInInstDir $R2 $R3
    ${If} $R3 == 1
      DeleteRegKey HKCU "${YAKALA_PROTOCOL_KEY}"
    ${EndIf}

    # An installer copy that an earlier install left.
    Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
    RMDir "${YAKALA_UPDATER_DIR}"

    Pop $R3
    Pop $R2
    Pop $R1
    Pop $R0
  ${EndIf}
!macroend
