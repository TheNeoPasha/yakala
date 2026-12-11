# Yakala's additions to electron-builder's one-click installer: electron-builder includes
# build/installer.nsh by itself (nsis.include defaults to it). Built-in NSIS commands, LogicLib and
# FileFunc only, and of the plug-ins System, which electron-builder's own installer uses as well: so the
# installer and its uninstaller carry the same plug-ins as before.

!define YAKALA_RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define YAKALA_APPROVED_KEY "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"
!define YAKALA_PROTOCOL_KEY "Software\Classes\yakala"
!define YAKALA_UPDATER_DIR "$LOCALAPPDATA\yakala-updater"

# ${FREE} = the free MB of ${DRIVE} ("C:") when they are fewer than ${NEED}, else "": also when Windows
# does not say how many there are. Changes $R5 and $R6.
!macro yakalaLacks DRIVE NEED FREE
  StrCpy ${FREE} ""
  System::Call 'kernel32::GetDiskFreeSpaceEx(t "${DRIVE}\", *l .R5, *l, *l) i .R6'
  ${If} $R6 <> 0
    System::Int64Op $R5 / 1048576
    Pop $R5
    ${If} $R5 < ${NEED}
      StrCpy ${FREE} $R5
    ${EndIf}
  ${EndIf}
!macroend

# The old version's uninstaller moves its files to a folder of its own in %TEMP% before it deletes them, also the
# Yakala.exe that an open AI app still runs: on one drive Windows allows that. For another drive Windows copies
# that file, leaves the running one where it is, and says that all is well. The old Yakala would be gone then, and
# the new one could not be put in its place. So when %TEMP% is on another drive, the old version's uninstaller,
# which inherits this, gets the folder in which Yakala's lies for that. Changes $R0 and $R1.
!macro yakalaStaysOnDrive
  ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    InitPluginsDir
    CreateDirectory "$PLUGINSDIR\yakala-drive"
    ClearErrors
    # Windows moves no folder to another drive, however %TEMP% has got there (a letter, a link).
    Rename "$PLUGINSDIR\yakala-drive" "$INSTDIR\yakala-drive"
    ${If} ${Errors}
      RMDir "$PLUGINSDIR\yakala-drive"
      ${GetParent} "$INSTDIR" $R0
      ClearErrors
      GetTempFileName $R1 $R0
      ${IfNot} ${Errors}
        Delete $R1
        System::Call 'kernel32::SetEnvironmentVariable(t "TMP", t R0)'
      ${EndIf}
    ${Else}
      RMDir "$INSTDIR\yakala-drive"
    ${EndIf}
    ClearErrors
  ${EndIf}
!macroend

# Before anything is closed or removed: is there room? electron-builder's installer does not ask. On a full
# drive it removes the old Yakala, cannot copy the new one, and says that Yakala "cannot be closed". It
# unpacks into %TEMP% and copies the files from there into the install folder, where an old Yakala makes room
# first. The packed files are about a third of the others; half is taken here.
!macro customInit
  !define /math YAKALA_FILES_MB ${APP_64_UNPACKED_SIZE} / 1024
  !define /math YAKALA_PACKED_MB ${YAKALA_FILES_MB} / 2
  !define /math YAKALA_TEMP_MB ${YAKALA_FILES_MB} + ${YAKALA_PACKED_MB}

  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  Push $R6
  ${Do}
    ${GetRoot} "$TEMP" $R0
    ${GetRoot} "$INSTDIR" $R1
    StrCpy $R2 ${YAKALA_TEMP_MB}
    StrCpy $R3 100
    ${IfNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      IntOp $R3 $R3 + ${YAKALA_FILES_MB}
    ${EndIf}
    ${If} $R0 == $R1
      IntOp $R3 $R3 + $R2
    ${Else}
      !insertmacro yakalaLacks $R0 $R2 $R4
    ${EndIf}
    ${If} $R0 == $R1
    ${OrIf} $R4 == ""
      StrCpy $R0 $R1
      StrCpy $R2 $R3
      !insertmacro yakalaLacks $R0 $R2 $R4
    ${EndIf}
    ${If} $R4 == ""
      ${ExitDo}
    ${EndIf}
    # In the installer's language, which electron-builder picks from Windows' among its own: by the primary language
    # of the LANGID (31 Turkish, 7 German, 10 Spanish, 16 Italian, 22 Portuguese, 25 Russian), else English
    # (Indonesian it has not). 112 is Windows' number for a full drive.
    IntOp $R6 $LANGUAGE & 0x3FF
    ${If} $R6 == 31
      StrCpy $R5 "Yakala'yı kurmak için yeterli boş yer yok.$\n$\n$R0 diskinde $R4 MB boş yer var, kurulum sırasında $R2 MB gerekiyor.$\n$\nBiraz yer açıp yeniden dene ya da iptal et. Bilgisayarında hiçbir şey değişmedi."
    ${ElseIf} $R6 == 7
      StrCpy $R5 "Für die Installation von Yakala ist nicht genug freier Speicherplatz vorhanden.$\n$\nAuf Laufwerk $R0 sind $R4 MB frei, die Installation braucht während des Vorgangs $R2 MB.$\n$\nSchaffe etwas Platz und versuche es erneut, oder brich ab. Auf deinem Computer wurde nichts verändert."
    ${ElseIf} $R6 == 10
      StrCpy $R5 "No hay suficiente espacio libre para instalar Yakala.$\n$\nLa unidad $R0 tiene $R4 MB libres, y la instalación necesita $R2 MB mientras se ejecuta.$\n$\nLibera espacio y vuelve a intentarlo, o cancela. No se cambió nada en tu equipo."
    ${ElseIf} $R6 == 16
      StrCpy $R5 "Spazio libero insufficiente per installare Yakala.$\n$\nSul disco $R0 ci sono $R4 MB liberi, ma durante la procedura di installazione servono $R2 MB.$\n$\nLibera dello spazio e riprova, oppure annulla. Sul computer non è stato modificato nulla."
    ${ElseIf} $R6 == 22
      StrCpy $R5 "Não há espaço livre suficiente para instalar o Yakala.$\n$\nA unidade $R0 tem $R4 MB livres, e a instalação precisa de $R2 MB enquanto é executada.$\n$\nLibere espaço e tente de novo, ou cancele. Nada foi alterado no seu computador."
    ${ElseIf} $R6 == 25
      StrCpy $R5 "Недостаточно свободного места для установки Yakala.$\n$\nНа диске $R0 свободно $R4 МБ, а во время установки нужно $R2 МБ.$\n$\nОсвободите место и повторите попытку или отмените установку. На вашем компьютере ничего не изменено."
    ${Else}
      StrCpy $R5 "There is not enough free space to install Yakala.$\n$\nDrive $R0 has $R4 MB free, and the installation needs $R2 MB while it runs.$\n$\nMake some room and try again, or cancel. Nothing on your computer has been changed."
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION|MB_SETFOREGROUND "$R5" /SD IDCANCEL IDRETRY +3
    SetErrorLevel 112
    Quit
  ${Loop}
  !insertmacro yakalaStaysOnDrive
  Pop $R6
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
!macroend

# After the files are in place. electron-builder copies the installer to
# %LOCALAPPDATA%\yakala-updater\installer.exe for electron-updater, and no option turns that off.
# Yakala's own updater (src/main/update) has no use for it: the copy (about 220 MB) goes. And what is started
# from here on has the person's own %TEMP% again (yakalaStaysOnDrive).
!macro customInstall
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  RMDir "${YAKALA_UPDATER_DIR}"

  Push $R0
  Push $R1
  ${GetParent} "$INSTDIR" $R0
  ReadEnvStr $R1 TMP
  ${If} $R1 == $R0
    System::Call 'kernel32::SetEnvironmentVariable(t "TMP", t "$TEMP")'
  ${EndIf}
  Pop $R1
  Pop $R0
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
