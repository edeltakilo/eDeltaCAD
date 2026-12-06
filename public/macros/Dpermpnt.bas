Sub Main

'This macro will erase all permanent points
Begin Dialog DELPERMPNTS 36,58, 143, 37, "Delete permanent points"
  Text 20,4,109,8, "Delete all permanent points"
  OKButton 28,16,37,12
  CancelButton 72,16,37,12
End Dialog

Dim ot As Long
Dim x As Double
Dim y As Double
Dim color As Long
Dim layer As String
Dim perm As Boolean
Dim dlg As DELPERMPNTS

Button = Dialog(dlg)

If Button = -1 Then
  ot = dcGetFirstObject("")
  While ot <> dcNone
    If ot = dcPoint Then
      dcGetPointData x, y, color, layer, perm
      If perm Then
        dcEraseCurrentObject
      End If
    End If
    ot = dcGetNextObject
  Wend
End If

End Sub
