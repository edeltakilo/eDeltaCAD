'----------------------------------------------------------------------
Sub Main()
Begin Dialog MAKEGEARDIALOG 50,47, 182, 74, "Gear Maker"
  Text 4,4,101,8, "Enter number of teeth"
  Text 4,12,65,12, "Gear to be drawn"
  TextBox 68,12,25,12, .IDD_NA
  Text 4,24,65,12, "Other gear"
  TextBox 68,24,25,12, .IDD_NB
  Text 4,40,97,12, "Distance between centers"
  TextBox 100,40,49,12, .IDD_Distance
  Text 4,56,97,12, "Backlash clearance"
  TextBox 100,56,49,12, .IDD_Backlash
  OKButton 136,4,37,12
  CancelButton 136,20,37,12
End Dialog
Dim dlg As MakeGearDialog
Dim ot As Long

If(dcSelectAll) Then dcEraseSelObjs
dcSetDrawingScale 1.0
dcSetLineParms dcBLACK, dcSOLID, dcTHIN
dcSetCircleParms dcBLACK, dcSOLID, dcTHIN
dcSetSplineParms dcBLACK, dcSOLID, dcTHIN


dlg.IDD_NA = "18"
dlg.IDD_NB = "30"
dlg.IDD_Distance = "5.0"
dlg.IDD_Backlash = ".005"
Button = Dialog(dlg)
If Button = -1 Then
  Make_Gear dlg.IDD_NB,dlg.IDD_NA,dlg.IDD_Distance,dlg.IDD_Backlash,dlg.IDD_Distance,0
  dcSelectAll
  dcSetSelectBase dlg.IDD_Distance,0
  dcRotateSelObjs 180
  dcGroupSelObjs "GEAR B"

  Make_Gear dlg.IDD_NA,dlg.IDD_NB,dlg.IDD_Distance,dlg.IDD_Backlash,0,0
  ot = dcGetFirstObject("")
  While ot <> dcNone
    If ot <> dcGroup Then
      dcSelectCurrentObject
    End If
    ot = dcGetNextObject
  Wend
  dcSetSelectBase 0,0
  dcGroupSelObjs "GEAR A"

  dcViewAll
End If
End Sub
'----------------------------------------------------------------------
Sub Make_Gear(ByVal NA As Double,ByVal NB As Double,ByVal D As Double,ByVal BACKLASH As Double, ByVal cx As Double, ByVal cy As Double)
Dim PA As Double  ' Pressure Angle, usually 20 or 25 degrees
Dim PI As Double  ' Pi
Dim DTR As Double ' Degrees to radians
Dim RPA As Double  ' Pitch Radius of Gear A
Dim RPB As Double  ' Pitch Radius of Gear B
Dim RBASEA As Double  ' Base Radius of Gear A
Dim RBASEB As Double  ' Base Radius of Gear B
Dim TPI As Double  ' Teeth Per Inch
Dim ADD As Double  ' Addendum Distance
Dim DED As Double  ' Dedendum Distance

Dim SR As Double
Dim RD As Double
Dim R As Double
Dim BL As Double
Dim PR As Double
Dim px As Double
Dim py As Double
Dim RZ As Double
Dim j As Double
Dim k As Double
Dim a(22) As Double
Dim b(22) As Double
Dim lnx As Double
Dim lny As Double
Dim tx As Double
Dim ty As Double
Dim bx As Double
Dim by As Double
Dim bbx As Double
Dim bby As Double
Dim lbx As Double
Dim lby As Double
Dim blnx As Double
Dim blny As Double
Dim an As Long

PA = 20
PI = 3.1415926535
DTR = PI/180

  RPA = D / (1+NB/NA)
  RPB = D - RPA
  RBASEA = RPA * Cos(PA*DTR)
  RBASEB = RPB * Cos(PA*DTR)
  TPI = NA / RPA / 2 'Diametral Pitch
  ADD = 1 / TPI
  DED = 1.25 / TPI

  dcCreateCircle cx, cy, RPA

  PR = Sqrt(RPA*RPA-RBASEA*RBASEA)
  px = PR*Cos(PR/RBASEA-PI/2) + RBASEA*Cos(PR/RBASEA)
  py = PR*Sin(PR/RBASEA-PI/2)+ RBASEA*Sin(PR/RBASEA)
  PR = Atn(py/px)

  If(RPA-DED < RBASEA) Then
    SR = RBASEA
    a(1) = SR * Cos(-PR)
    a(2) = SR * Sin(-PR)
    lnx = (RPA-DED) * Cos(-PR)
    lny = (RPA-DED) * Sin(-PR)
  Else
    SR = RPA-DED
    R = Sqrt(SR*SR-RBASEA*RBASEA)
    a(1) = R*Cos(R/RBASEA-PR-PI/2) + RBASEA*Cos(R/RBASEA-PR)
    a(2) = R*Sin(R/RBASEA-PR-PI/2)+ RBASEA*Sin(R/RBASEA-PR)
    lnx = a(1)
    lny = a(2)
  End If 

  an = 3
  For j=.1 To 1.0 Step .1
  RD = j*(RPA+ADD - SR)+SR
  R = Sqrt(RD*RD-RBASEA*RBASEA)
  a(an) = R*Cos(R/RBASEA-PR-PI/2) + RBASEA*Cos(R/RBASEA-PR)
  a(an+1) = R*Sin(R/RBASEA-PR-PI/2)+ RBASEA*Sin(R/RBASEA-PR)
  an = an + 2
  Next j

  BL = BACKLASH * NA / RPA / 2 / PI
  For j=21 To 22 Step 2
    R = 2*PI/NA*(k+.5 - BL)
    b(j) = a(j) * Cos(R) + a(j+1) * Sin(R) + cx
    b(j+1) = a(j) * Sin(R) - a(j+1) * Cos(R) + cy
    blnx = lnx * Cos(R) + lny * Sin(R) + cx
    blny = lnx * Sin(R) - lny * Cos(R) + cy
  Next j
  lbx = b(1)
  lby = b(2)
  If((blnx <> b(1))Or(blny <> b(2))) Then
    lbx = blnx
    lby = blny
  End If

  For k=1 To NA
    For j=1 To 22 Step 2
      R = 2*PI/NA*k
      b(j) = a(j) * Cos(R) - a(j+1) * Sin(R) + cx
      b(j+1) = a(j) * Sin(R) + a(j+1) * Cos(R) + cy
      blnx = lnx * Cos(R) - lny * Sin(R) + cx
      blny = lnx * Sin(R) + lny * Cos(R) + cy
    Next j
    tx = b(21)
    ty = b(22)  
    dcCreateSpline b(1), 11, False
    bbx = b(1)
    bby = b(2)
    If((blnx <> b(1))Or(blny <> b(2))) Then
    bbx = blnx
    bby = blny
    dcCreateLine  blnx, blny, b(1), b(2)
    End If

    For j=1 To 22 Step 2
      R = 2*PI/NA*(k+.5 - BL)
      b(j) = a(j) * Cos(R) + a(j+1) * Sin(R) + cx
      b(j+1) = a(j) * Sin(R) - a(j+1) * Cos(R) + cy
      blnx = lnx * Cos(R) + lny * Sin(R) + cx
      blny = lnx * Sin(R) - lny * Cos(R) +cy
    Next j
    dcCreateSpline b(1), 11, False
    bx = b(1)
    by = b(2)
    If((blnx <> b(1))Or(blny <> b(2))) Then
    bx = blnx
    by = blny
    dcCreateLine  blnx, blny, b(1), b(2)
    End If

    dcCreateLine  tx, ty, b(21), b(22)
    dcCreateLine  lbx, lby, bbx, bby
    lbx = bx
    lby = by
  Next k


End Sub
'----------------------------------------------------------------------
Function Sqrt(ByVal n As Double) As Double
Sqrt = Exp(Log(n)/2)
End Function
'----------------------------------------------------------------------
