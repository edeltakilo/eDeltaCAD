Sub Main

Begin Dialog FINDTEXT 36,58, 143, 47, "Text Search"
  Text 8,4,109,8, "Text Search"
  TextBox 8,12,125,12, .EditBox_1
  PushButton 24,28,37,12, "Find", .Find
  PushButton 72,28,37,12, "Cancel", .Cancel
End Dialog
Begin Dialog NEXTTEXT 36,58, 143, 47, "Text Search"
  Text 8,4,109,8, "Text Search"
  TextBox 8,12,125,12, .EditBox_1
  PushButton 24,28,37,12, "Next", .Next
  PushButton 72,28,37,12, "Cancel", .Cancel
End Dialog

Dim ot As Long
Dim xa As Double
Dim ya As Double
Dim xb As Double
Dim yb As Double
Dim xt As Double
Dim yt As Double
Dim vert(640) As Double 
Dim num As Long 
Dim TextData As String
Dim dimtype As Long
Dim extline As Long
Dim dimangle As Double
Dim extlineangle As Double
Dim xchar As Double
Dim xline As Double
Dim rad As Double
Dim angle As Double
Dim height As Double
Dim width As Double
Dim font As String
Dim style As String
Dim flags As Long
Dim color As Long
Dim layer As String
Dim dlgf As FINDTEXT
Dim dlgn As NEXTTEXT
Dim stext As String
Dim l As Double
Dim b As Double
Dim r As Double
Dim t As Double
Dim exitloop As Boolean
Dim found As Boolean

Button = Dialog(dlgf)
stext = dlgf.EditBox_1

If Button = 2 Then Exit Sub

exitloop = False
found = False
ot = dcGetFirstObject("")
While ot <> dcNone
  If ot = dcText Then
    dcGetTextData xa, ya, TextData, xchar, xline, angle, height, _ 
            width, font, style, flags, color, layer 
    If Is_In_String (stext, TextData) Then
      found = True
      dcGetObjectBox l, b, r, t
      dcViewBox l, b, r, t
      dlgn.EditBox_1 = stext
      Button = Dialog(dlgn)
      If Button = 2 Then exitloop = True
    End If
  End If

  If ot = dcCText Then
    dcGetCTextData xa, ya, TextData, xchar, angle, height, _ 
            rad, font, style, flags, color, layer 
    If Is_In_String (stext, TextData) Then
      found = True
      dcGetObjectBox l, b, r, t
      dcViewBox l, b, r, t
      dlgn.EditBox_1 = stext
      Button = Dialog(dlgn)
      If Button = 2 Then exitloop = True
    End If
  End If

  If ot = dcSPText Then
    num = 320
    dcGetSPTextData vert(1), num, TextData, xchar, height, _ 
          font, style, flags, color, layer 
    If Is_In_String (stext, TextData) Then
      found = True
      dcGetObjectBox l, b, r, t
      dcViewBox l, b, r, t
      dlgn.EditBox_1 = stext
      Button = Dialog(dlgn)
      If Button = 2 Then exitloop = True
    End If
  End If

  If ot = dcDimension Then
    dcGetDimData xa, ya, xb, yb, xt, yt, TextData, _
         dimtype, extline, dimangle, extlineangle, height, _
         font, style, color, layer
    If Is_In_String (stext, TextData) Then
      found = True
      dcGetObjectBox l, b, r, t
      dcViewBox l, b, r, t
      dlgn.EditBox_1 = stext
      Button = Dialog(dlgn)
      If Button = 2 Then exitloop = True
    End If
  End If

  ot = dcGetNextObject
  If exitloop Then ot = dcNone
Wend

If Not found Then 
  MsgBox "Nothing found"
Else
  MsgBox "Done"
End If

End Sub

Function Is_In_String(a As String, b As String) As Boolean
Dim alen As Long
Dim blen As Long
Dim j As Long
Dim n As Long
Dim k As Long
Dim tot As Long

alen = Len(a)
blen = Len(b)
If alen > blen Then Is_In_String = False:Exit Function

n = blen - alen + 1

For j=1 To n
  tot = 0
  For k=1 To alen
    If UCase(Mid(a,k,1)) = UCase(Mid(b,j+tot,1)) Then
      tot = tot + 1
    Else
      Exit For
    End If
  Next k
  If tot = alen Then Is_In_String = True:Exit Function
Next j

Is_In_String = False
End Function
