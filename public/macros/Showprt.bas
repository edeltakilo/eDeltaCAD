Const ofl = "Print Region Finder Layer"

Sub Main

Begin Dialog SHOWPRTR 33,65, 109, 39, "Show Print Regions"
  PushButton 4,4,93,12, "Show Print Regions", .showpr
  PushButton 4,20,93,12, "Hide Print Regions", .hidepr
End Dialog

Dim dlg As SHOWPRTR

Button = Dialog(dlg)

If(Button = 1) Then
  ShowPR
ElseIf(Button = 2) Then
  HidePR
End If

End Sub
'-----------------------------------------------------------------------
Sub ShowPR
Dim current_layer As String
Dim prname As String
Dim j As Long
Dim n As Long
Dim scale As Double
Dim ll As Double
Dim rr As Double
Dim tt As Double
Dim bb As Double
Dim vll As Double
Dim vrr As Double
Dim vtt As Double
Dim vbb As Double
Dim orient As Long
Dim cx As Double
Dim cy As Double
Dim w As Double
Dim h As Double

dcUpdateDisplay False

If(Not dcDoesLayerExist (ofl)) Then
  dcAddLayer ofl
End If
dcGetCurrentLayer current_layer
dcSetCurrentLayer ofl
dcSaveAllParms

dcSetShapesParms dcBLUE, dcSOLID, dcTHIN

n = dcGetNumberofPrintRegions
For j = 1 To n
  dcGetPrintRegionName j, prname
  dcGetPrintRegionData prname, ss, ll, bb, rr, tt, orient
  If ll = 0 And bb = 0 And rr = 0 And tt = 0 Then
    dcGetExtentRect ll, bb, rr, tt
  End If 
  dcCreateBox ll, bb, rr, tt
  If j = 1 Then
    vll = ll: vbb = bb: vrr = rr: vtt = tt
  Else
    If ll < vll Then vll = ll
    If bb < vbb Then vbb = bb
    If rr > vrr Then vrr = rr
    If tt > vtt Then vtt = tt
 End If
Next j

w = (vrr - vll)*1.05
h = (vtt - vbb)*1.05
cx = (vll + vrr)/2.0
cy = (vbb + vtt)/2.0
vll = cx - w/2
vrr = cx + w/2
vbb = cy - h/2
vtt = cy + h/2
dcViewBox vll, vbb, vrr, vtt

dcRestoreAllParms
dcSetCurrentLayer current_layer
dcUpdateDisplay True
End Sub
'-----------------------------------------------------------------------
Sub HidePR
Dim ot As Long
Dim layer As String

dcUpdateDisplay False

ot = dcGetFirstObject("")
While ot <> dcNone
  dcGetObjectLayer layer
  If(layer = ofl) Then
    dcEraseCurrentObject
  End If
  ot = dcGetNextObject
Wend

If(dcDoesLayerExist (ofl)) Then
  dcDeleteLayer ofl
End If
dcUpdateDisplay True

End Sub
'-----------------------------------------------------------------------
