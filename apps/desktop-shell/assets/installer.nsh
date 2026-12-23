; ADR-197 5.c: borra la entrada RunOnce de recuperacion cuando la instalacion termina bien.
; Si el instalador se corta antes de llegar aca, el valor queda y Windows vuelve a correr
; el instalador en el proximo inicio de sesion. ASCII a proposito: NSIS lee este archivo sin BOM.
!macro customInstall
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\RunOnce" "AnonlyUpdateRecovery"
  !insertmacro forEachConvertExtension addConvertMenu
!macroend

; ADR-258 12: "Convertir con Anonly" en el menu del clic derecho. Solo agrega una accion a
; cada extension: no cambia el programa con que se abre. La lista es la de
; src/convert-requests.ts, y un test lo comprueba.
!macro forEachConvertExtension ACTION
  !insertmacro ${ACTION} "pdf"
  !insertmacro ${ACTION} "docx"
  !insertmacro ${ACTION} "xlsx"
  !insertmacro ${ACTION} "pptx"
  !insertmacro ${ACTION} "doc"
  !insertmacro ${ACTION} "xls"
  !insertmacro ${ACTION} "ppt"
  !insertmacro ${ACTION} "odt"
  !insertmacro ${ACTION} "ods"
  !insertmacro ${ACTION} "odp"
  !insertmacro ${ACTION} "png"
  !insertmacro ${ACTION} "jpg"
  !insertmacro ${ACTION} "jpeg"
  !insertmacro ${ACTION} "webp"
  !insertmacro ${ACTION} "gif"
  !insertmacro ${ACTION} "bmp"
  !insertmacro ${ACTION} "avif"
  !insertmacro ${ACTION} "tif"
  !insertmacro ${ACTION} "tiff"
!macroend

!macro addConvertMenu EXT
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.${EXT}\shell\AnonlyConvert" "" "Convertir con Anonly"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.${EXT}\shell\AnonlyConvert" "Icon" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}",0'
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.${EXT}\shell\AnonlyConvert" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.${EXT}\shell\AnonlyConvert\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --convert "%1"'
!macroend

!macro removeConvertMenu EXT
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.${EXT}\shell\AnonlyConvert"
!macroend

!macro customUnInstall
  !insertmacro forEachConvertExtension removeConvertMenu
!macroend
