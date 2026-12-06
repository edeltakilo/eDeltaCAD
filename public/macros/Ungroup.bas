Sub main

Begin Dialog UNGROUP 36,58, 143, 37, "Un-Group all groups"
  Text 20,4,109,8, "Un-Group all groups"
  OKButton 28,16,37,12
  CancelButton 72,16,37,12
End Dialog

Dim dlg As UNGROUP
Dim ot As Long
Dim found As Boolean

Button = Dialog(dlg)

If Button = -1 Then

' You can either use the following code (using "dcUnGroupCurrentObject"),
' or you can use "dcUnGroupAllGroups"
  found = true
  While found
    found = false
    ot = dcGetFirstObject("")
    While ot <> dcNone
      If ot = dcGroup Then
        dcUnGroupCurrentObject
        found = true
      End If
      ot = dcGetNextObject
    Wend
  Wend
End If

End Sub
