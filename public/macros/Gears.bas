' Gears.bas


Const pitchlength = 0.5
Const toothheight = pitchlength *.5
Const pi          = 3.1415926535897932384626433832795028841971
Const cdiameter   = 0.15
Const numgears    = 6

Dim numteeth(numgears) As Long
Dim gearx(numgears) As Double
Dim geary(numgears) As Double

Sub Main
Dim x As Double
Dim y As Double

dcSetDrawingWindowMode dcMaximizeWin
If dcSelectAll Then dcEraseSelObjs

dcUpdateDisplay False

x = 0:y = 0
gearx(1) = x:geary(1) = y
dcMakeGear x, y, 1.5, 1, 0

x = x + 2
gearx(2) = x:geary(2) = y
dcMakeGear x, y, 0.5, 2, 15

x = x + 1.5*Cos(45/180*pi)
y = y + 1.5*Sin(45/180*pi)
gearx(3) = x:geary(3) = y
dcMakeGear x, y, 1.0, 3, 24

x = x + 1.75*Cos(-75/180*pi)
y = y + 1.75*Sin(-75/180*pi)
gearx(4) = x:geary(4) = y
dcMakeGear x, y, 0.75, 4, 12

x = x + 2.75*Cos(-115/180*pi)
y = y + 2.75*Sin(-115/180*pi)
gearx(5) = x:geary(5) = y
dcMakeGear x, y, 2.0, 5, 8.5

x = x + 2.75*Cos(170/180*pi)
y = y + 2.75*Sin(170/180*pi)
gearx(6) = x:geary(6) = y
dcMakeGear x, y, 0.75, 6, 10

dcViewAll
dcUpdateDisplay True

dcAnimate

End Sub

Sub dcAnimate
Dim i As Long
Dim j As Long
Dim ai As Double
Dim a As Double

ai = 5 * pi / 180
For j = 1 To 75
  dcUpdateDisplay False
  For i = 1 To numgears
    If (i = 1) Then
       a = ai
    Else 
       a = -a * numteeth(i-1) / numteeth(i)
    End If
    dcSelectObjInBox gearx(i)-cdiameter, geary(i)-cdiameter, gearx(i)+cdiameter, geary(i)+cdiameter
    dcRotateSelObjs a * 180 / pi
  Next i
  dcUnSelectAll
  dcUpdateDisplay True
Delay
Next j
End Sub

Sub Delay
Dim d As Double
d = 0
For i = 1 To 20000
d = d + 1
Next i
End Sub

Sub dcMakeGear(ByVal ccx As Double, ByVal ccy As Double, ByVal rad As Double, _ 
               ByVal gnum As Long, ByVal ba As Double)
Dim n As Long
Dim nn As Long
Dim num As Long
Dim pa As Double
Dim x As Double
Dim y As Double
Dim lx As Double
Dim ly As Double
Dim rmaj As Double
Dim rmin As Double
Dim cx As Double
Dim cy As Double
Dim gname As String

gname = "Gear"+Format(gnum)

cx = 1000
cy = 1000
ba = ba/360*2*pi

rmin = rad - toothheight*.55
rmaj = rad + toothheight*.45

num = 2 * pi * rad / pitchlength
numteeth(gnum) = num
pa = 2 * pi / num
lx = cx + rmin * Cos(ba)
ly = cy + rmin * Sin(ba)
For n = 1 To num
  x = cx + rmin * Cos(ba+pa*.25)
  y = cy + rmin * Sin(ba+pa*.25)
  dcCreateLine x, y, lx, ly
  lx = x:ly = y

  x = cx + rmaj * Cos(ba+pa*.5)
  y = cy + rmaj * Sin(ba+pa*.5)
  dcCreateLine x, y, lx, ly
  lx = x:ly = y

  x = cx + rmaj * Cos(ba+pa*.75)
  y = cy + rmaj * Sin(ba+pa*.75)
  dcCreateLine x, y, lx, ly
  lx = x:ly = y

  x = cx + (rad - toothheight/2.0) * Cos(ba+pa)
  y = cy + (rad - toothheight/2.0) * Sin(ba+pa)
  dcCreateLine x, y, lx, ly
  lx = x:ly = y

  ba = ba + pa
Next n

dcCreateCircle cx, cy, rad-toothheight
dcCreateCircle cx, cy, cdiameter
dcCreateCircle cx, cy, cdiameter*2.0

AddSpokes cx, cy, rad-toothheight, cdiameter*2.0, 7

dcSelectObjInBox cx-5, cy-5, cx+5, cy+5
dcSetSelectBase cx, cy
dcGroupSelObjs gname

dcSelectObjInBox cx-5, cy-5, cx+5, cy+5
dcSetSelectBase cx, cy
dcMoveSelObjs ccx-cx, ccy-cy

dcUnSelectAll

End Sub

Sub AddSpokes(ByVal cx As Double, ByVal cy As Double, ByVal rbig As Double, ByVal rlittle As Double, ByVal num As Long)
Dim a As Double

a = 0
While a < 2*pi
dcCreateLine cx+rlittle*Cos(a), cy+rlittle*Sin(a), cx+rbig*Cos(a), cy+rbig*Sin(a)
a = a + pi/5
Wend

End Sub
