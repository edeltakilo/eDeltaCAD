Const ofl = "Object Finder Layer"

Sub Main

Begin Dialog OBJFINDR 33,65, 109, 39, "Object Finder"
  PushButton 4,4,93,12, "Find all objects", .findobjs
  PushButton 4,20,93,12, "Remove object lines", .removeobjs
End Dialog

Dim dlg As OBJFINDR

Button = Dialog(dlg)

If(Button = 1) Then
  ShowObjectBoxandLines
ElseIf(Button = 2) Then
  RemoveObjectBoxandLines
End If

End Sub
'-----------------------------------------------------------------------
Sub RemoveObjectBoxandLines
Dim gname As String

dcUpdateDisplay False

Remove_from_Group "" 'Main drawing (not in a group)

If(dcGetFirstGroupName(gname)) Then
  If(dcOpenGroupWindow (gname)) Then
    Remove_from_Group gname
    dcClose
  End If
  While(dcGetNextGroupName(gname))
    If(dcOpenGroupWindow (gname)) Then
      Remove_from_Group gname
      dcClose
    End If
  Wend
End If

If(dcDoesLayerExist (ofl)) Then
  dcClearUndo
  dcDeleteLayer ofl
End If
dcUpdateDisplay True

End Sub
'-----------------------------------------------------------------------
Sub ShowObjectBoxandLines
Dim current_layer As String
Dim gname As String

dcUpdateDisplay False

If(Not dcDoesLayerExist (ofl)) Then
  dcAddLayer ofl
End If
dcGetCurrentLayer current_layer
dcSetCurrentLayer ofl
dcSaveAllParms

dcSetLineParms dcRED, dcSOLID, dcTHIN
dcSetShapesParms dcBLUE, dcSOLID, dcTHIN

Find_In_Group "" 'Main drawing (not in a group)

If(dcGetFirstGroupName(gname)) Then
  If(dcOpenGroupWindow (gname)) Then
    Find_In_Group gname
    dcClose
  End If
  While(dcGetNextGroupName(gname))
    If(dcOpenGroupWindow (gname)) Then
      Find_In_Group gname
      dcClose
    End If
  Wend
End If

dcRestoreAllParms
dcSetCurrentLayer current_layer
dcUpdateDisplay True
End Sub
'-----------------------------------------------------------------------
Sub Find_In_Group(ByVal groupname As String)
Dim ot As Long
Dim x As Double
Dim y As Double
Dim layer As String
Dim objLeft As Double
Dim objBottom As Double
Dim objRight As Double
Dim objTop As Double

ot = dcGetFirstObject(groupname)
While ot <> dcNone
  Call Getxylayer(ot, x, y, layer)

  If(layer <> ofl) Then
    dcCreateLine 0, 0, x, y
    dcGetObjectBox objLeft, objBottom, objRight, objTop
    dcCreateBox objLeft, objBottom, objRight, objTop

  End If

  ot = dcGetNextObject
Wend

End Sub
'-----------------------------------------------------------------------
Sub Remove_from_Group(ByVal groupname As String)
Dim ot As Long
Dim x As Double
Dim y As Double
Dim layer As String

ot = dcGetFirstObject(groupname)
While ot <> dcNone
  dcGetObjectLayer layer
  If(layer = ofl) Then
    dcEraseCurrentObject
  End If
  ot = dcGetNextObject
Wend

End Sub
'-----------------------------------------------------------------------
Sub Getxylayer(ByVal ot, ByRef x As Double, ByRef y As Double, ByRef layer As String)
If(ot = dcPoint) Then
  Call Find_Point_On_Point(x, y, layer)
ElseIf(ot = dcLine) Then
  Call Find_Point_On_Line(x, y, layer)
ElseIf(ot = dcCircle) Then
  Call Find_Point_On_Circle(x, y, layer)
ElseIf(ot = dcShape) Then
  Call Find_Point_On_Shape(x, y, layer)
ElseIf(ot = dcSpline) Then
  Call Find_Point_On_Spline(x, y, layer)
ElseIf(ot = dcText) Then
  Call Find_Point_On_Text(x, y, layer)
ElseIf(ot = dcCText) Then
  Call Find_Point_On_CText(x, y, layer)
ElseIf(ot = dcSPText) Then
  Call Find_Point_On_SPText(x, y, layer)
ElseIf(ot = dcDimension) Then
  Call Find_Point_On_Dimension(x, y, layer)
ElseIf(ot = dcGroup) Then
  Call Find_Point_On_Group(x, y, layer)
ElseIf(ot = dcPicture) Then
  Call Find_Point_On_Picture(x, y, layer)
End If
End Sub
'-----------------------------------------------------------------------
Sub Find_Point_On_Point(ByRef x As Double, ByRef y As Double, ByRef layer As String)
Dim color As Long
Dim perm As Boolean
dcGetPointData x, y, color, layer, perm
End Sub
'-----------------------------------------------------------------------
Sub Find_Point_On_Line(ByRef x As Double, ByRef y As Double, ByRef layer As String)
Dim xb As Double
Dim yb As Double
Dim color As Long
Dim lt As Long
Dim lw As Long
Dim arrow As Long
dcGetLineData x, y, xb, yb, color, lt, lw, layer, arrow
End Sub
'-----------------------------------------------------------------------
Sub Find_Point_On_Circle(ByRef x As Double, ByRef y As Double, ByRef layer As String)
Dim cx As Double
Dim cy As Double
Dim xb As Double
Dim yb As Double
Dim wrad As Double
Dim hrad As Double
Dim angle As Double
Dim arrow As Long
Dim color As Long
Dim lt As Long
Dim lw As Long
dcGetCircleData cx, cy, x, y, xb, yb, hrad, wrad, angle, arrow, color, lt, lw, layer
End Sub
'-----------------------------------------------------------------------
Sub Find_Point_On_Shape(ByRef x As Double, ByRef y As Double, ByRef layer As String)
Dim vert(1496) As Double
Dim num As Long
Dim color As Long
Dim lt As Long
Dim lw As Long
num = 748
dcGetShapeData vert(1), num, color, lt, lw, layer
x = vert(1)
y = vert(2)
End Sub
'-----------------------------------------------------------------------
Sub Find_Point_On_Spline(ByRef x As Double, ByRef y As Double, ByRef layer As String)
Dim vert(496) As Double
Dim num As Long
Dim color As Long
Dim lt As Long
Dim lw As Long
Dim opensp As Boolean
num = 248
dcGetSplineData vert(1), num, color, lt, lw, layer, opensp
x = vert(1)
y = vert(2)
End Sub
'-----------------------------------------------------------------------
Sub Find_Point_On_Text(ByRef x As Double, ByRef y As Double, ByRef layer As String)
Dim Text As String
Dim xchar As Double
Dim xline As Double
Dim angle As Double
Dim height As Double
Dim width As Double
Dim font As String
Dim style As String
Dim flags As Long
Dim color As Long
dcGetTextData x, y, Text, xchar, xline, angle, height, width, font, style, flage, color, layer
End Sub
'-----------------------------------------------------------------------
Sub Find_Point_On_CText(ByRef x As Double, ByRef y As Double, ByRef layer As String)
Dim Text As String 
Dim xchar As Double 
Dim angle As Double 
Dim height As Double 
Dim rad As Double 
Dim font As String 
Dim style As String 
Dim flags As Long 
Dim color As Long 
dcGetCTextData x, y, Text, xchar, angle, height, rad, font, style, flags, color, layer 
End Sub
'-----------------------------------------------------------------------
Sub Find_Point_On_SPText(ByRef x As Double, ByRef y As Double, ByRef layer As String)
Dim vert(640) As Double 
Dim num As Long 
Dim j As Long 
Dim Text As String 
Dim xchar As Double 
Dim height As Double 
Dim font As String 
Dim style As String 
Dim flags As Long 
Dim color As Long 
num = 320
dcGetSPTextData vert(1), num, Text, xchar, height, font, style, flags, color, layer 
x = vert(1)
y = vert(2)
End Sub
'-----------------------------------------------------------------------
Sub Find_Point_On_Dimension(ByRef x As Double, ByRef y As Double, ByRef layer As String)
Dim xa As Double
Dim ya As Double
Dim xt As Double
Dim yt As Double
Dim Text As String
Dim dimtype As Long
Dim extline As Long
Dim dimangle As Double
Dim extlineangle As Double
Dim height As Double
Dim font As String
Dim style As String
Dim color As Long
dcGetDimData xa, ya, x, y, xt, yt, Text, dimtype, extline, dimangle, extlineangle, _
        height, font, style, color, layer
End Sub
'-----------------------------------------------------------------------
Sub Find_Point_On_Group(ByRef x As Double, ByRef y As Double, ByRef layer As String)
Dim gname As String
Dim scale As Double
Dim angle As Double
Dim mirror As Boolean
dcGetGroupData x, y, gname, scale, angle, mirror, layer
End Sub
'-----------------------------------------------------------------------
Sub Find_Point_On_Picture(ByRef x As Double, ByRef y As Double, ByRef layer As String)
Dim pictype As Long
Dim xx As Double
Dim yy As Double
Dim w As Double
Dim h As Double
Dim ow As Double
Dim oh As Double
dcGetPictureData pictype, xx, yy, w, h, ow, oh, layer
x = xx - w/2
y = yy - h/2
End Sub
'-----------------------------------------------------------------------
